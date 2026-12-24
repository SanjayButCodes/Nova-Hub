import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { mock } from 'node:test';
import type { BriefingWeather } from '../src/types/hub';
import type { RawGoogleCalendarEvent, RawGoogleTask } from '../src/types/google';
import { DeviceHub } from './device';
import type { Workspace } from './google';
import { emptyHubState } from './sanitize';
import { Store, type UserRecord } from './store';

const NOW = new Date('2026-12-23T04:00:00Z');
const MINUTE = 60_000;

const WEATHER: BriefingWeather = {
  tempC: 24,
  condition: 'Clear Sky',
  highC: 29,
  lowC: 20,
  windKmh: 12,
  location: 'Kochi',
};

const EVENTS: RawGoogleCalendarEvent[] = [
  { id: 'e1', summary: 'Team sync', start: { dateTime: '2026-12-23T05:30:00Z' }, end: { dateTime: '2026-12-23T06:30:00Z' } },
];

interface Fakes {
  listEvents: Workspace['listEvents'];
  listTaskLists: Workspace['listTaskLists'];
  listTasks: Workspace['listTasks'];
  weather: () => Promise<BriefingWeather>;
}

interface Harness {
  hub: DeviceHub;
  store: Store;
  fakes: Fakes;
  user: () => UserRecord;
  command: (id: string, command: string, payload: Record<string, unknown>) => void;
  sync: (body?: Record<string, unknown>) => ReturnType<DeviceHub['sync']>;
  status: () => ReturnType<DeviceHub['getStatus']>['status'];
}

/** Runs `body` with a fake clock and a hub whose Google and weather calls are replaceable. */
async function withHub(body: (h: Harness) => Promise<void>): Promise<void> {
  mock.timers.enable({ apis: ['Date', 'setTimeout'], now: NOW });
  const warn = mock.method(console, 'warn', () => {});
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-queue-'));
  const store = new Store(dir);
  try {
    store.createUser({ id: 'u1', email: 'me@example.com', name: 'Me' });
    store.update('u1', (u) => {
      u.state = emptyHubState('Asia/Kolkata');
    });

    const fakes: Fakes = {
      listEvents: async () => EVENTS,
      listTaskLists: async () => [{ id: 'first', title: 'First' }],
      listTasks: async (_user, listId): Promise<RawGoogleTask[]> => [
        { id: 't1', title: `from ${listId}`, status: 'needsAction' },
      ],
      weather: async () => WEATHER,
    };
    const workspace: Workspace = {
      isLinked: () => true,
      forget: () => {},
      listEvents: (u, a, b) => fakes.listEvents(u, a, b),
      listTaskLists: (u) => fakes.listTaskLists(u),
      listTasks: (u, id) => fakes.listTasks(u, id),
      createTask: async () => {
        throw new Error('not used');
      },
      setTaskStatus: async () => {
        throw new Error('not used');
      },
      deleteTask: async () => {},
    };
    const hub = new DeviceHub(store, workspace, () => fakes.weather());
    const user = () => {
      const u = store.getUser('u1');
      assert.ok(u);
      return u;
    };

    await body({
      hub,
      store,
      fakes,
      user,
      command: (id, command, payload) => {
        hub.enqueueCommand(user(), { id, command, payload });
      },
      sync: (input = {}) => hub.sync(user(), { snapshotRev: -1, ...input }),
      status: () => hub.getStatus(user()).status,
    });
  } finally {
    mock.timers.reset();
    warn.mock.restore();
    store.flush();
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

const ids = (reply: { commands: Array<{ id: string }> }) => reply.commands.map((c) => c.id);

// ---- R9-01 ------------------------------------------------------------------

test('a report cannot clear Bluetooth or hotspot mode while the enable command is still queued', async () => {
  await withHub(async (h) => {
    h.command('bt', 'BLUETOOTH_MODE', { enabled: true });
    await h.sync({ status: { bluetoothMode: false, wifiConnected: true } });
    assert.equal(h.status().bluetoothMode, true);

    // Once the Nova has acked the command its own report is the truth again.
    await h.sync({ ack: ['bt'], status: { bluetoothMode: false } });
    assert.equal(h.status().bluetoothMode, false);

    h.command('hs', 'HOTSPOT_MODE', { enabled: true, ssid: 'Nova-Hub', password: '12345678' });
    await h.sync({ status: { hotspotMode: false } });
    assert.equal(h.status().hotspotMode, true);
    assert.equal(h.status().hotspotSsid, 'Nova-Hub');

    await h.sync({ status: { hotspotMode: true, hotspotSsid: 'Nova-Hub' } });
    assert.equal(h.status().hotspotMode, true);
  });
});

test('the exit events clear Bluetooth and hotspot mode even with an enable command queued', async () => {
  await withHub(async (h) => {
    h.command('bt', 'BLUETOOTH_MODE', { enabled: true });
    await h.sync({ status: { event: 'BLUETOOTH_EXITED' } });
    assert.equal(h.status().bluetoothMode, false);

    h.command('hs', 'HOTSPOT_MODE', { enabled: true, ssid: 'Nova-Hub', password: '', redirectUrl: 'http://192.168.4.1' });
    assert.equal(h.status().hotspotRedirectUrl, 'http://192.168.4.1/');
    await h.sync({ status: { event: 'HOTSPOT_EXITED' } });
    assert.equal(h.status().hotspotMode, false);
    assert.equal(h.status().hotspotSsid, null);
    assert.equal(h.status().hotspotRedirectUrl, null);
  });
});

test('the hotspot redirect choice reaches the Nova as a mode, and a link only goes with "custom"', async () => {
  await withHub(async (h) => {
    const sent = async (id: string, payload: Record<string, unknown>) => {
      h.command(id, 'HOTSPOT_MODE', { enabled: true, ssid: 'Nova-Hub', password: '', ...payload });
      const res = (await h.sync()) as { commands: Array<{ id: string; payload: Record<string, unknown> }> };
      const command = res.commands.find((c) => c.id === id);
      assert.ok(command);
      await h.sync({ ack: [id] });
      return command.payload;
    };

    const own = await sent('a', { redirectMode: 'default', redirectUrl: 'https://ignored.example' });
    assert.equal(own.redirectMode, 'default');
    assert.equal(own.redirectUrl, '');

    const link = await sent('b', { redirectMode: 'custom', redirectUrl: 'https://example.com' });
    assert.equal(link.redirectMode, 'custom');
    assert.equal(link.redirectUrl, 'https://example.com/');
    assert.equal(h.status().hotspotRedirectUrl, 'https://example.com/');

    const none = await sent('c', { redirectMode: 'none' });
    assert.equal(none.redirectMode, 'none');
    assert.equal(none.redirectUrl, '');
    assert.equal(h.status().hotspotRedirectUrl, null);

    const older = await sent('d', { redirectUrl: 'http://192.168.4.1' });  // a web app from before the mode existed
    assert.equal(older.redirectMode, 'custom');
    assert.equal((await sent('e', {})).redirectMode, 'default');
  });
});

test('a hotspot next to the home Wi-Fi keeps the Wi-Fi flag and still lets the Nova go offline', async () => {
  await withHub(async (h) => {
    await h.sync({ status: { wifiConnected: true, connectedWifi: 'Home' } });
    h.command('hs', 'HOTSPOT_MODE', { enabled: true, ssid: 'Nova-Hub', password: '' });
    assert.equal(h.status().hotspotMode, true);
    assert.equal(h.status().wifiConnected, true, 'switching the hotspot on does not take the Wi-Fi away');

    await h.sync({
      ack: ['hs'],
      status: { hotspotMode: true, hotspotSsid: 'Nova-Hub', wifiConnected: true, connectedWifi: 'Home' },
    });
    assert.equal(h.status().isOnline, true);
    mock.timers.tick(10 * MINUTE);
    assert.equal(h.status().isOnline, false, 'it keeps checking in, so silence means offline');

    // A setup hotspot has no Wi-Fi and cannot check in, so the last known state stays.
    await h.sync({ status: { hotspotMode: true, wifiConnected: false } });
    mock.timers.tick(10 * MINUTE);
    assert.equal(h.status().isOnline, true);
  });
});

test('a disable command does not hold the flag', async () => {
  await withHub(async (h) => {
    h.command('bt-on', 'BLUETOOTH_MODE', { enabled: true });
    h.command('bt-off', 'BLUETOOTH_MODE', { enabled: false });
    await h.sync({ status: { bluetoothMode: false } });
    assert.equal(h.status().bluetoothMode, false);
  });
});

// ---- R9-03 ------------------------------------------------------------------

test('commands expire after a time that fits their type', async () => {
  await withHub(async (h) => {
    h.command('ring', 'ALARM_TRIGGER', { alarmId: 'a1' });
    h.command('dismiss', 'ALARM_DISMISS', { speakMorningBrief: true });
    h.command('start', 'POMODORO_START', { phase: 'focus' });
    h.command('pause', 'POMODORO_PAUSE', {});
    h.command('reset', 'POMODORO_RESET', {});
    h.command('phase', 'POMODORO_SWITCH_PHASE', { phase: 'break' });
    h.command('bt', 'BLUETOOTH_MODE', { enabled: true });
    h.command('hs', 'HOTSPOT_MODE', { enabled: true });
    h.command('wifi', 'WIFI_CONNECT', { ssid: 'Home' });
    h.command('list', 'WIFI_PROFILES_SYNC', { networks: [{ ssid: 'Home', password: 'secret123' }] });
    h.command('cfg', 'POMODORO_CONFIG', { focusMinutes: 30, breakMinutes: 10 });

    assert.equal(ids(await h.sync()).length, 10);

    mock.timers.tick(119_000);
    assert.equal(ids(await h.sync()).length, 10);

    mock.timers.tick(2_000);
    assert.deepEqual(ids(await h.sync()), ['bt', 'hs', 'wifi', 'list', 'cfg']);

    mock.timers.tick(5 * MINUTE);
    assert.deepEqual(ids(await h.sync()), ['list', 'cfg']);

    mock.timers.tick(24 * 60 * MINUTE);
    assert.deepEqual(ids(await h.sync()), []);
  });
});

// ---- R9-04 ------------------------------------------------------------------

test('the pending Wi-Fi name stays until the Nova reports that network, a join result, or 60 seconds pass', async () => {
  await withHub(async (h) => {
    h.command('join', 'WIFI_CONNECT', { ssid: '  New  Net ', password: 'pw' });
    assert.equal(h.status().pendingWifiSsid, 'New  Net');

    const reply = await h.sync({ status: { connectedWifi: 'Old Net', wifiConnected: true } });
    assert.equal((reply.commands[0].payload as { ssid: string }).ssid, 'New  Net');
    assert.equal(h.status().pendingWifiSsid, 'New  Net');

    await h.sync({ status: { connectedWifi: 'NEW  net', wifiConnected: true } });
    assert.equal(h.status().pendingWifiSsid, null);

    h.command('join2', 'WIFI_CONNECT', { ssid: 'Other' });
    await h.sync({ status: { connectedWifi: 'Old Net', event: 'WIFI_CONNECT_FAILED' } });
    assert.equal(h.status().pendingWifiSsid, null);

    h.command('join3', 'WIFI_CONNECT', { ssid: 'Cafe' });
    await h.sync({ status: { event: 'WIFI_CONNECTED' } });
    assert.equal(h.status().pendingWifiSsid, null);

    h.command('join4', 'WIFI_CONNECT', { ssid: 'Slow' });
    mock.timers.tick(59_000);
    assert.equal(h.status().pendingWifiSsid, 'Slow');
    mock.timers.tick(2_000);
    assert.equal(h.status().pendingWifiSsid, null);
  });
});

test('a Wi-Fi list command keeps the names exactly and does not mark a pending network', async () => {
  await withHub(async (h) => {
    h.command('list', 'WIFI_PROFILES_SYNC', {
      networks: [
        { ssid: ' My  Home ', password: 'secret123' },
        { ssid: 'Phone', password: '' },
      ],
    });
    assert.equal(h.status().pendingWifiSsid, null);

    const reply = await h.sync();
    const networks = (reply.commands[0].payload as { networks: Array<{ ssid: string }> }).networks;
    assert.deepEqual(networks.map((n) => n.ssid), ['My  Home', 'Phone']);
  });
});

// ---- R9-05 ------------------------------------------------------------------

test('a slow Google answer never holds the Nova for longer than 2.5 seconds and is asked only once', async () => {
  await withHub(async (h) => {
    const events = deferred<RawGoogleCalendarEvent[]>();
    let calls = 0;
    h.fakes.listEvents = () => {
      calls += 1;
      return events.promise;
    };

    const first = h.sync();
    const second = h.sync();
    await flush();
    mock.timers.tick(2_499);
    await flush();
    mock.timers.tick(1);
    const [a, b] = await Promise.all([first, second]);

    assert.equal(calls, 1);
    assert.deepEqual(a.snapshot?.events, []);
    assert.deepEqual(b.snapshot?.events, []);
    assert.equal(a.snapshot?.tasks.open, 1, 'the fast services are still answered');

    events.resolve(EVENTS);
    await flush();
    const later = await h.sync();
    assert.equal(calls, 1);
    assert.equal(later.snapshot?.events[0].title, 'Team sync');
  });
});

test('an expired cache entry is answered at once while it refreshes in the background', async () => {
  await withHub(async (h) => {
    assert.equal((await h.sync()).snapshot?.events[0].title, 'Team sync');

    const fresh = deferred<RawGoogleCalendarEvent[]>();
    let calls = 0;
    h.fakes.listEvents = () => {
      calls += 1;
      return fresh.promise;
    };

    mock.timers.tick(61_000);
    const old = await h.sync();
    assert.equal(old.snapshot?.events[0].title, 'Team sync');
    await h.sync();
    assert.equal(calls, 1, 'one shared refresh');

    fresh.resolve([{ ...EVENTS[0], id: 'e2', summary: 'Moved meeting' }]);
    await flush();
    assert.equal((await h.sync()).snapshot?.events[0].title, 'Moved meeting');
  });
});

test('a failed refresh keeps the old data and waits before it tries again', async () => {
  await withHub(async (h) => {
    await h.sync();
    let calls = 0;
    h.fakes.listEvents = async () => {
      calls += 1;
      throw new Error('Google is down');
    };

    mock.timers.tick(61_000);
    await h.sync();
    await flush();
    assert.equal(calls, 1);
    assert.equal((await h.sync()).snapshot?.events[0].title, 'Team sync');
    assert.equal(calls, 1, 'no new attempt inside the retry delay');

    mock.timers.tick(31_000);
    await h.sync();
    await flush();
    assert.equal(calls, 2);
    assert.equal((await h.sync()).snapshot?.events[0].title, 'Team sync');
  });
});

test('slow weather is skipped after 2.5 seconds and used when it arrives', async () => {
  await withHub(async (h) => {
    const weather = deferred<BriefingWeather>();
    h.fakes.weather = () => weather.promise;

    const pending = h.sync();
    await flush();
    mock.timers.tick(2_500);
    assert.equal((await pending).snapshot?.weather, null);

    weather.resolve(WEATHER);
    await flush();
    assert.equal((await h.sync()).snapshot?.weather?.location, 'Kochi');
  });
});

test('a change made in the web app is picked up without holding the sync', async () => {
  await withHub(async (h) => {
    await h.sync();
    const next = deferred<RawGoogleTask[]>();
    h.fakes.listTasks = () => next.promise;

    h.command('tasks', 'SYNC_TASKS_HABITS', { openTasks: 0 });
    const reply = await h.sync();
    assert.equal(reply.snapshot?.tasks.top[0], 'from first', 'the old list is answered while the new one loads');

    next.resolve([{ id: 't9', title: 'New one', status: 'needsAction' }]);
    await flush();
    assert.equal((await h.sync()).snapshot?.tasks.top[0], 'New one');
  });
});

// ---- R9-06 ------------------------------------------------------------------

test('a stored briefing is used only on the day it was written', async () => {
  await withHub(async (h) => {
    const script = 'Good morning. This is the stored briefing text.';
    const store = (updatedAt: string) =>
      h.store.update('u1', (u) => {
        u.briefing = { summaryLine: 'Summary', highlights: [], tips: [], voiceScript: script, updatedAt };
      });

    store('2026-12-23T01:00:00Z');
    assert.match((await h.sync()).snapshot?.briefing ?? '', /stored briefing text/);

    // 2026-12-22 22:00 in Kolkata is still "yesterday" there.
    store('2026-12-22T16:30:00Z');
    const old = await h.sync();
    assert.doesNotMatch(old.snapshot?.briefing ?? '', /stored briefing text/);
    assert.ok((old.snapshot?.briefing ?? '').length > 0);

    store('not a date');
    assert.doesNotMatch((await h.sync()).snapshot?.briefing ?? '', /stored briefing text/);
  });
});

// ---- R9-07 ------------------------------------------------------------------

test('the Nova counts the tasks of the list the web app selected', async () => {
  await withHub(async (h) => {
    h.fakes.listTaskLists = async () => [
      { id: 'first', title: 'First' },
      { id: 'second', title: 'Second' },
    ];
    assert.deepEqual((await h.sync()).snapshot?.tasks.top, ['from first']);

    h.command('pick', 'SYNC_TASKS_HABITS', { openTasks: 1, taskListId: 'second' });
    assert.deepEqual((await h.sync()).snapshot?.tasks.top, ['from second']);

    // A command without a list keeps the choice; a list that is gone falls back to the first one.
    h.command('again', 'SYNC_TASKS_HABITS', { openTasks: 1 });
    assert.deepEqual((await h.sync()).snapshot?.tasks.top, ['from second']);

    h.command('gone', 'SYNC_TASKS_HABITS', { openTasks: 1, taskListId: 'deleted-list' });
    assert.deepEqual((await h.sync()).snapshot?.tasks.top, ['from first']);
  });
});

// ---- R9-10 ------------------------------------------------------------------

test('an event whose title has no ASCII letters still shows up on the Nova', async () => {
  await withHub(async (h) => {
    h.fakes.listEvents = async () => [{ ...EVENTS[0], summary: '\u4F1A\u8B70' }];
    assert.equal((await h.sync()).snapshot?.events[0].title, '(event)');
  });
});
