import { Capacitor } from '@capacitor/core';
import { LocalNotifications, type LocalNotificationSchema } from '@capacitor/local-notifications';
import type { AlarmItem, CalendarEvent, PushNotificationConfig } from '../types/hub';
import {
  ALARM_CHANNEL_ID,
  LEGACY_REMINDER_CHANNEL_ID,
  REMINDER_CHANNEL_ID,
  immediateNotificationId,
  isScheduledId,
  planNotifications,
  type PlannedNotification,
} from './schedule';

export interface NativeScheduleInput {
  alarms: readonly AlarmItem[];
  events: readonly CalendarEvent[];
  remindersEnabled: boolean;
  /** Minutes before an event to remind; defaults to 5. */
  leadMinutes?: number;
}

export interface NativeSyncResult {
  /** True only when everything planned was scheduled and the stale entries were removed. */
  ok: boolean;
  scheduled: number;
  failed: number;
}

type PermissionState = PushNotificationConfig['permissionState'];

let channelsReady: Promise<void> | null = null;
let queue: Promise<void> = Promise.resolve();
// Sources that have a native schedule right now; the in-app reminder skips them to avoid a double alert.
let scheduledAlarmIds = new Set<string>();
let scheduledEventIds = new Set<string>();

export function nativeAlertsSupported(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('LocalNotifications');
}

function ensureChannels(): Promise<void> {
  channelsReady ??= (async () => {
    await LocalNotifications.createChannel({
      id: ALARM_CHANNEL_ID,
      name: 'Alarms',
      description: 'Nova Hub alarms',
      importance: 4,
      visibility: 1,
      vibration: true,
    });
    await LocalNotifications.createChannel({
      id: REMINDER_CHANNEL_ID,
      name: 'Reminders',
      description: 'Upcoming events and Nova status',
      importance: 4,
      visibility: 0,
      vibration: true,
    });
    // Android keeps the old channel's settings (public lock-screen text) until it is deleted.
    await LocalNotifications.deleteChannel({ id: LEGACY_REMINDER_CHANNEL_ID }).catch(() => undefined);
  })().catch((error) => {
    channelsReady = null;
    throw error;
  });
  return channelsReady;
}

async function hasPermission(): Promise<boolean> {
  try {
    return (await LocalNotifications.checkPermissions()).display === 'granted';
  } catch {
    return false;
  }
}

async function exactAlarmsAllowed(): Promise<boolean> {
  try {
    return (await LocalNotifications.checkExactNotificationSetting()).exact_alarm === 'granted';
  } catch {
    return false;
  }
}

function toPermissionState(display: string): PermissionState {
  if (display === 'granted') return 'granted';
  if (display === 'denied') return 'denied';
  return 'default';
}

/** Asks for the notification permission (and the exact-alarm setting once) on the phone. */
export async function requestNativeAlerts(): Promise<{ permissionState: PermissionState; message: string }> {
  if (!nativeAlertsSupported()) {
    return { permissionState: 'unsupported', message: 'Notifications are not available in this app build.' };
  }
  try {
    let display = (await LocalNotifications.checkPermissions()).display;
    if (display !== 'granted') display = (await LocalNotifications.requestPermissions()).display;
    const permissionState = toPermissionState(display);
    if (permissionState !== 'granted') {
      return {
        permissionState,
        message:
          permissionState === 'denied'
            ? 'Notifications are blocked. Turn them on for Nova Hub in Android settings.'
            : 'Notification permission was dismissed.',
      };
    }
    await ensureChannels();
    let exact = await exactAlarmsAllowed();
    if (!exact) {
      // Opens the system "Alarms & reminders" screen so alarms ring on time.
      const status = await LocalNotifications.changeExactNotificationSetting().catch(() => undefined);
      exact = status?.exact_alarm === 'granted' || (await exactAlarmsAllowed());
    }
    return {
      permissionState,
      message: exact
        ? 'Alerts are on, even when Nova Hub is closed.'
        : 'Alerts are on, but alarms may be late until you allow "Alarms & reminders" for Nova Hub in Android settings.',
    };
  } catch {
    return { permissionState: 'unsupported', message: 'Could not turn notifications on.' };
  }
}

function toSchema(item: PlannedNotification, exact: boolean): LocalNotificationSchema {
  return {
    id: item.id,
    title: item.title,
    body: item.body,
    channelId: item.channelId,
    isExactNotification: exact,
    extra: { kind: item.kind, sourceId: item.sourceId },
    schedule: item.daily
      ? { on: { hour: item.daily.hour, minute: item.daily.minute, second: 0 }, allowWhileIdle: true }
      : { at: item.at, allowWhileIdle: true },
  };
}

async function applySchedule(input: NativeScheduleInput): Promise<NativeSyncResult> {
  if (!nativeAlertsSupported() || !(await hasPermission())) {
    scheduledAlarmIds = new Set();
    scheduledEventIds = new Set();
    return { ok: false, scheduled: 0, failed: 0 };
  }
  await ensureChannels();
  // Exact alarms need a user setting; without it, schedule() would open the settings screen on every sync.
  const exact = await exactAlarmsAllowed();

  // Read the clock last, so the planner's cut-off is not stale after the awaits above.
  const planned = planNotifications({ ...input, now: new Date() });
  const scheduledOk = new Set<number>();
  if (planned.length > 0) {
    try {
      await LocalNotifications.schedule({ notifications: planned.map((p) => toSchema(p, exact)) });
      for (const p of planned) scheduledOk.add(p.id);
    } catch {
      // One bad entry fails the whole batch: retry singly so the rest still ring.
      for (const p of planned) {
        try {
          await LocalNotifications.schedule({ notifications: [toSchema(p, exact)] });
          scheduledOk.add(p.id);
        } catch {
          // This one stays with the in-app reminder.
        }
      }
    }
  }
  const done = planned.filter((p) => scheduledOk.has(p.id));
  scheduledAlarmIds = new Set(done.filter((p) => p.kind === 'alarm').map((p) => p.sourceId));
  scheduledEventIds = new Set(done.filter((p) => p.kind === 'event').map((p) => p.sourceId));
  const failed = planned.length - done.length;

  // New entries replace old ones with the same id; only now are the leftovers removed.
  let cleaned = true;
  try {
    const keep = new Set(planned.map((p) => p.id));
    const pending = await LocalNotifications.getPending();
    const stale = pending.notifications.filter((n) => isScheduledId(n.id) && !keep.has(n.id)).map((n) => ({ id: n.id }));
    if (stale.length > 0) await LocalNotifications.cancel({ notifications: stale });
  } catch {
    cleaned = false;
  }
  return { ok: failed === 0 && cleaned, scheduled: done.length, failed };
}

/** Replaces the scheduled Nova notifications (alarms and event reminders) with the planned ones. */
export function syncNativeSchedule(input: NativeScheduleInput): Promise<NativeSyncResult> {
  const run = queue.then(() => applySchedule(input)).catch((): NativeSyncResult => ({ ok: false, scheduled: 0, failed: 0 }));
  queue = run.then(() => undefined);
  return run;
}

/** Shows a notification right now. Returns false if the phone did not allow it. */
export async function showNativeNotification(params: {
  title: string;
  body: string;
  tag: string;
}): Promise<boolean> {
  if (!nativeAlertsSupported() || !(await hasPermission())) return false;
  // Alarms and event reminders that are already scheduled natively ring on their own.
  if (params.tag.startsWith('nova-alarm-') && scheduledAlarmIds.has(params.tag.slice('nova-alarm-'.length))) {
    return true;
  }
  if (params.tag.startsWith('nova-cal-') && scheduledEventIds.has(params.tag.slice('nova-cal-'.length))) {
    return true;
  }
  try {
    await ensureChannels();
    await LocalNotifications.schedule({
      notifications: [
        {
          id: immediateNotificationId(params.tag),
          title: params.title,
          body: params.body,
          channelId: REMINDER_CHANNEL_ID,
          isExactNotification: false,
        },
      ],
    });
    return true;
  } catch {
    return false;
  }
}
