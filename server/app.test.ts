import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it } from 'node:test';
import type { BriefingWeather } from '../src/types/hub';
import { createApp } from './app';
import { loadConfig, type Config } from './config';

const WEATHER: BriefingWeather = {
  tempC: 21,
  condition: 'Clear Sky',
  highC: 25,
  lowC: 15,
  windKmh: 8,
  location: 'Testville',
};

const ALL_SCOPES =
  'openid email profile https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/tasks';

/** A tiny stand-in for Google's OAuth, Calendar and Tasks servers. */
async function startFakeGoogle() {
  const state = {
    refreshCount: 0,
    revoked: false,
    rejectNextApiCall: false,
    profile: { sub: '1234567890', email: 'Owner@Example.com', email_verified: true, name: 'Owner Person' },
    tasks: [
      { id: 'task1', title: 'Buy milk', status: 'needsAction' },
      { id: 'task2', title: 'Old task', status: 'completed' },
    ] as Array<Record<string, unknown>>,
  };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url ?? '/', 'http://fake');
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const send = (status: number, data?: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(data === undefined ? '' : JSON.stringify(data));
    };

    if (url.pathname === '/token') {
      const form = new URLSearchParams(raw);
      if (form.get('grant_type') === 'authorization_code') {
        return form.get('code') === 'good-code'
          ? send(200, { access_token: 'at-code', refresh_token: 'rt-1', expires_in: 3600, scope: ALL_SCOPES })
          : send(400, { error: 'invalid_grant' });
      }
      if (form.get('grant_type') === 'refresh_token') {
        if (state.revoked || form.get('refresh_token') !== 'rt-1') return send(400, { error: 'invalid_grant' });
        state.refreshCount += 1;
        return send(200, { access_token: `at-${state.refreshCount}`, expires_in: 3600 });
      }
      return send(400, { error: 'unsupported_grant_type' });
    }

    if (!req.headers.authorization?.startsWith('Bearer at-')) {
      return send(401, { error: { message: 'Invalid credentials' } });
    }
    if (url.pathname === '/userinfo') return send(200, state.profile);

    if (state.rejectNextApiCall) {
      state.rejectNextApiCall = false;
      return send(401, { error: { message: 'Token expired' } });
    }

    if (url.pathname === '/calendar/calendars/primary/events') {
      // One long event that fills the requested day, so "now" always falls inside it.
      const min = new Date(url.searchParams.get('timeMin') ?? '').getTime();
      const max = new Date(url.searchParams.get('timeMax') ?? '').getTime();
      return send(200, {
        items: [
          {
            id: 'ev1',
            summary: 'Long meeting',
            status: 'confirmed',
            start: { dateTime: new Date(min).toISOString() },
            end: { dateTime: new Date(max - 60_000).toISOString() },
          },
        ],
      });
    }
    if (url.pathname === '/tasks/users/@me/lists') {
      return send(200, { items: [{ id: 'list1', title: 'My Tasks' }] });
    }
    if (url.pathname === '/tasks/lists/list1/tasks') {
      if (req.method === 'POST') {
        const created = { id: `task${state.tasks.length + 1}`, status: 'needsAction', ...JSON.parse(raw) };
        state.tasks.unshift(created);
        return send(200, created);
      }
      return send(200, { items: state.tasks });
    }
    const taskMatch = /^\/tasks\/lists\/list1\/tasks\/([^/]+)$/.exec(url.pathname);
    if (taskMatch) {
      const index = state.tasks.findIndex((t) => t.id === taskMatch[1]);
      if (index < 0) return send(404, { error: { message: 'Not found' } });
      if (req.method === 'DELETE') {
        state.tasks.splice(index, 1);
        return send(204);
      }
      state.tasks[index] = { ...state.tasks[index], ...JSON.parse(raw) };
      return send(200, state.tasks[index]);
    }
    return send(404, { error: { message: 'Unknown fake endpoint' } });
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { url, state, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

/** Minimal browser: keeps cookies and never follows redirects. */
class Browser {
  cookies = new Map<string, string>();
  constructor(readonly base: string) {}

  async request(pathname: string, init: RequestInit & { json?: unknown } = {}): Promise<Response> {
    const headers = new Headers(init.headers);
    if (this.cookies.size > 0) {
      headers.set('cookie', [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; '));
    }
    let body = init.body;
    if (init.json !== undefined) {
      body = JSON.stringify(init.json);
      headers.set('content-type', 'application/json');
    }
    const res = await fetch(this.base + pathname, { ...init, headers, body, redirect: 'manual' });
    for (const line of res.headers.getSetCookie()) {
      const [pair] = line.split(';');
      const eq = pair.indexOf('=');
      const name = pair.slice(0, eq);
      if (/Max-Age=0|Expires=Thu, 01 Jan 1970/i.test(line)) this.cookies.delete(name);
      else this.cookies.set(name, pair.slice(eq + 1));
    }
    return res;
  }

  async json(pathname: string, init?: RequestInit & { json?: unknown }) {
    const res = await this.request(pathname, init);
    return { status: res.status, body: (await res.json().catch(() => null)) as any };
  }
}

async function startApp(env: Record<string, string>, google?: { url: string }) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-test-'));
  const cfg: Config = loadConfig(
    {
      APP_URL: 'http://localhost:3999',
      DATA_DIR: dataDir,
      ...(google
        ? {
            GOOGLE_CLIENT_ID: 'client-id',
            GOOGLE_CLIENT_SECRET: 'client-secret',
            GOOGLE_AUTH_URL: `${google.url}/auth`,
            GOOGLE_TOKEN_URL: `${google.url}/token`,
            GOOGLE_USERINFO_URL: `${google.url}/userinfo`,
            GOOGLE_CALENDAR_API: `${google.url}/calendar`,
            GOOGLE_TASKS_API: `${google.url}/tasks`,
          }
        : {}),
      ...env,
    },
    dataDir,
  );
  const { app, store } = await createApp(cfg, { weather: async () => WEATHER });
  const server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return {
    base,
    dataDir,
    store,
    close: async () => {
      store.flush();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

describe('Google sign-in, calendar, tasks and the ESP32 sync', () => {
  let google: Awaited<ReturnType<typeof startFakeGoogle>>;
  let app: Awaited<ReturnType<typeof startApp>>;
  let browser: Browser;
  let deviceToken = '';

  const device = async (body: unknown, token = deviceToken) => {
    const res = await fetch(`${app.base}/api/esp32/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };

  before(async () => {
    google = await startFakeGoogle();
    app = await startApp({}, google);
    browser = new Browser(app.base);
  });

  after(async () => {
    await app.close();
    await google.close();
  });

  it('refuses API calls and page data when signed out', async () => {
    assert.equal((await browser.json('/api/state')).status, 401);
    const me = await browser.json('/api/auth/me');
    assert.equal(me.body.user, null);
    assert.equal(me.body.googleConfigured, true);
    assert.equal(me.body.aiBriefing, false);
  });

  it('starts Google sign-in with offline access and a state cookie', async () => {
    const res = await browser.request('/auth/google');
    assert.equal(res.status, 302);

    const location = new URL(res.headers.get('location') ?? '');
    assert.equal(location.origin + location.pathname, `${google.url}/auth`);
    assert.equal(location.searchParams.get('client_id'), 'client-id');
    assert.equal(location.searchParams.get('access_type'), 'offline');
    assert.equal(location.searchParams.get('redirect_uri'), 'http://localhost:3999/auth/google/callback');
    assert.match(location.searchParams.get('scope') ?? '', /calendar\.events\.readonly/);
    assert.match(location.searchParams.get('scope') ?? '', /auth\/tasks/);
    assert.ok(browser.cookies.has('nova_oauth'));
  });

  it('rejects a callback with the wrong state', async () => {
    const res = await browser.request('/auth/google/callback?code=good-code&state=forged');
    assert.equal(res.headers.get('location'), '/?auth_error=state');
    assert.equal((await browser.json('/api/auth/me')).body.user, null);
  });

  it('signs in, keeps the refresh token private and links Google', async () => {
    const start = await browser.request('/auth/google');
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');

    const res = await browser.request(`/auth/google/callback?code=good-code&state=${state}`);
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/');

    const me = await browser.json('/api/auth/me');
    assert.equal(me.body.user.email, 'owner@example.com');
    assert.equal(me.body.googleLinked, true);

    const file = path.join(app.dataDir, 'users', '1234567890.json');
    assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).googleRefreshToken, 'rt-1');
    if (process.platform !== 'win32') {
      assert.equal(fs.statSync(file).mode & 0o777, 0o600);
    }
  });

  it('does not let a second Google account into a single-owner Nova Hub', async () => {
    google.state.profile = { sub: '999', email: 'other@example.com', email_verified: true, name: 'Other' };
    const stranger = new Browser(app.base);
    const start = await stranger.request('/auth/google');
    const state = new URL(start.headers.get('location') ?? '').searchParams.get('state');
    const res = await stranger.request(`/auth/google/callback?code=good-code&state=${state}`);
    assert.equal(res.headers.get('location'), '/?auth_error=not_allowed');
    assert.equal((await stranger.json('/api/auth/me')).body.user, null);
    google.state.profile = { sub: '1234567890', email: 'Owner@Example.com', email_verified: true, name: 'Owner Person' };
  });

  it('proxies Google Calendar and refreshes an expired access token by itself', async () => {
    const range = `timeMin=${encodeURIComponent('2026-12-23T00:00:00Z')}&timeMax=${encodeURIComponent('2026-12-24T00:00:00Z')}`;
    const first = await browser.json(`/api/google/calendar/events?${range}`);
    assert.equal(first.status, 200);
    assert.equal(first.body.items[0].summary, 'Long meeting');

    const refreshesBefore = google.state.refreshCount;
    google.state.rejectNextApiCall = true;
    const retried = await browser.json(`/api/google/calendar/events?${range}`);
    assert.equal(retried.status, 200);
    assert.equal(google.state.refreshCount, refreshesBefore + 1);
  });

  it('rejects calendar ranges that are invalid or too long', async () => {
    assert.equal((await browser.json('/api/google/calendar/events?timeMin=nope&timeMax=nope')).status, 400);
    const huge = '/api/google/calendar/events?timeMin=2026-01-01T00:00:00Z&timeMax=2026-12-31T00:00:00Z';
    assert.equal((await browser.json(huge)).status, 400);
  });

  it('lists, adds, completes and deletes Google Tasks', async () => {
    const lists = await browser.json('/api/google/tasks/lists');
    assert.equal(lists.body.items[0].id, 'list1');

    const created = await browser.json('/api/google/tasks/lists/list1/tasks', {
      method: 'POST',
      json: { title: 'Call mom' },
    });
    assert.equal(created.body.title, 'Call mom');

    const done = await browser.json(`/api/google/tasks/lists/list1/tasks/${created.body.id}`, {
      method: 'PATCH',
      json: { status: 'completed' },
    });
    assert.equal(done.body.status, 'completed');

    assert.equal((await browser.json('/api/google/tasks/lists/list1/tasks/task1', { method: 'DELETE' })).status, 200);
    const left = await browser.json('/api/google/tasks/lists/list1/tasks');
    assert.ok(!left.body.items.some((t: { id: string }) => t.id === 'task1'));

    const bad = await browser.json('/api/google/tasks/lists/list1/tasks/task2', {
      method: 'PATCH',
      json: { status: 'banana' },
    });
    assert.equal(bad.status, 400);
  });

  it('blocks state-changing requests that come from another website', async () => {
    const res = await browser.request('/api/nova/commands', {
      method: 'POST',
      json: { command: 'POMODORO_PAUSE', payload: {} },
      headers: { 'Sec-Fetch-Site': 'cross-site' },
    });
    assert.equal(res.status, 403);
  });

  it('saves settings with clean values and a growing revision', async () => {
    const before = (await browser.json('/api/state')).body;
    assert.equal(before.state, null);

    const saved = await browser.json('/api/state', {
      method: 'PUT',
      json: {
        state: {
          alarms: [{ id: 'a1', time: '07:30', label: 'Wake up', enabled: true, tone: 'chime', rampSeconds: 999 }],
          habits: [{ id: 'h1', title: 'Water', streak: 2, completedToday: false, createdAt: 'now' }],
          wifiNetworksMeta: [{ id: 'w1', ssid: 'HomeWiFi', password: 'secret', priority: 1 }],
          esp32Config: { maxVolumePct: 5000, ntpServer: 'time.google.com' },
          locationPref: { mode: 'city', city: 'Hyderabad', needs: '' },
          timezone: 'Asia/Kolkata',
          injected: 'ignored',
        },
      },
    });
    assert.equal(saved.status, 200);

    const after = (await browser.json('/api/state')).body;
    assert.equal(after.rev, before.rev + 1);
    assert.equal(after.state.alarms[0].rampSeconds, 60);
    assert.equal(after.state.esp32Config.maxVolumePct, 100);
    assert.equal(after.state.esp32Config.ntpServer, 'time.google.com');
    assert.equal(after.state.timezone, 'Asia/Kolkata');
    assert.equal(after.state.wifiNetworksMeta[0].password, '');
    assert.equal('injected' in after.state, false);

    assert.equal((await browser.json('/api/state', { method: 'PUT', json: { state: 'nope' } })).status, 400);
  });

  it('turns the AI briefing off cleanly when there is no Gemini key', async () => {
    const res = await browser.json('/api/briefing', { method: 'POST', json: {} });
    assert.equal(res.status, 503);
    assert.equal(res.body.code, 'ai_disabled');
  });

  it('gives the ESP32 a device token and rejects a wrong one', async () => {
    const info = await browser.json('/api/device');
    deviceToken = info.body.deviceToken;
    assert.ok(deviceToken.length >= 40);
    assert.ok(Array.isArray(info.body.lanUrls));

    assert.equal((await device({}, 'not-the-token')).status, 401);
    assert.equal((await device({}, '')).status, 401);
  });

  it('answers an ESP32 check-in with a snapshot of today', async () => {
    await browser.json('/api/google/tasks/lists/list1/tasks', { method: 'POST', json: { title: 'Write report' } });

    const reply = await device({
      status: { wifiConnected: true, connectedWifi: 'HomeWiFi', ntpSynced: true, storedAlarmCount: 1 },
    });
    assert.equal(reply.status, 200);
    assert.equal(reply.body.pollSeconds, 5);

    const snap = reply.body.snapshot;
    assert.equal(snap.googleLinked, true);
    assert.equal(snap.timezone, 'Asia/Kolkata');
    assert.equal(snap.events[0].title, 'Long meeting');
    assert.equal(snap.tasks.open, 1);
    assert.deepEqual(snap.tasks.top, ['Write report']);
    assert.equal(snap.habits.total, 1);
    assert.equal(snap.weather.location, 'Testville');
    assert.equal(snap.alarms[0].time, '07:30');
    assert.equal(snap.config.maxVolumePct, 100);
    assert.match(snap.briefing, /^[\x20-\x7E]+$/);

    const status = (await browser.json('/api/nova/status')).body.status;
    assert.equal(status.isOnline, true);
    assert.equal(status.connectedWifi, 'HomeWiFi');
    assert.equal(status.ntpSynced, true);
  });

  it('only sends a snapshot again when something changed', async () => {
    const first = await device({});
    const rev = first.body.snapshotRev;
    assert.equal((await device({ snapshotRev: rev })).body.snapshot, null);

    await browser.json('/api/nova/commands', {
      method: 'POST',
      json: {
        command: 'SYNC_ALARMS',
        payload: { alarms: [{ id: 'a2', time: '06:00', label: 'Early', enabled: true, tone: 'bell', rampSeconds: 10 }] },
      },
    });
    const changed = await device({ snapshotRev: rev });
    assert.notEqual(changed.body.snapshotRev, rev);
    assert.equal(changed.body.snapshot.alarms[0].id, 'a2');
  });

  it('queues action commands until the ESP32 acknowledges them', async () => {
    const send = (command: string, payload: Record<string, unknown>, id: string) =>
      browser.json('/api/nova/commands', { method: 'POST', json: { id, command, payload } });

    await send('POMODORO_START', { phase: 'focus', durationSeconds: 99999, secondsRemaining: 1500, evil: '<script>' }, 'c1');
    await send('POMODORO_CONFIG', { focusMinutes: 40, breakMinutes: 10 }, 'c2');
    await send('POMODORO_CONFIG', { focusMinutes: 50, breakMinutes: 10 }, 'c3');
    await send('ALARM_TRIGGER', { alarmId: 'a2', label: 'Wake \u{1F600} up', tone: 'nonsense', rampSeconds: 500 }, 'c4');
    const wifi = await send('WIFI_CONNECT', { ssid: 'CafeNet', password: 'pw123456' }, 'c5');
    assert.equal(wifi.body.status.pendingWifiSsid, 'CafeNet');

    const first = await device({});
    const ids = first.body.commands.map((c: { id: string }) => c.id);
    assert.deepEqual(ids, ['c1', 'c3', 'c4', 'c5']);

    const start = first.body.commands.find((c: { id: string }) => c.id === 'c1').payload;
    assert.deepEqual(start, { phase: 'focus', durationSeconds: 5400, secondsRemaining: 1500 });
    const trigger = first.body.commands.find((c: { id: string }) => c.id === 'c4').payload;
    assert.equal(trigger.tone, 'chime');
    assert.equal(trigger.rampSeconds, 60);
    assert.match(trigger.label, /^[\x20-\x7E]+$/);

    const again = await device({ ack: ['c1', 'c4'] });
    assert.deepEqual(again.body.commands.map((c: { id: string }) => c.id), ['c3', 'c5']);

    const state = (await browser.json('/api/state')).body.state;
    assert.equal(state.pomodoro.focusMinutes, 50);
  });

  it('rejects unknown or incomplete commands', async () => {
    const run = (json: unknown) => browser.json('/api/nova/commands', { method: 'POST', json });
    assert.equal((await run({ command: 'FORMAT_DISK', payload: {} })).status, 400);
    assert.equal((await run({ command: 'WIFI_CONNECT', payload: {} })).status, 400);
    assert.equal((await run({ command: 'POMODORO_PAUSE' })).status, 400);
    assert.equal((await run({ command: 'HOTSPOT_MODE', payload: { enabled: true, redirectUrl: 'javascript:alert(1)' } })).status, 400);
  });

  it('tracks Bluetooth and hotspot mode reported by the ESP32', async () => {
    await browser.json('/api/nova/commands', { method: 'POST', json: { command: 'BLUETOOTH_MODE', payload: { enabled: true } } });
    assert.equal((await browser.json('/api/nova/status')).body.status.bluetoothMode, true);

    await device({ status: { bluetoothMode: false, wifiConnected: true, event: 'BLUETOOTH_EXITED' } });
    const status = (await browser.json('/api/nova/status')).body.status;
    assert.equal(status.bluetoothMode, false);
    assert.equal(status.lastEvent, 'BLUETOOTH_EXITED');
  });

  it('stops accepting the old device token after it is replaced', async () => {
    const oldToken = deviceToken;
    const rotated = await browser.json('/api/device/token', { method: 'POST', json: {} });
    assert.notEqual(rotated.body.deviceToken, oldToken);
    assert.equal((await device({}, oldToken)).status, 401);
    assert.equal((await device({}, rotated.body.deviceToken)).status, 200);
    deviceToken = rotated.body.deviceToken;
  });

  it('marks Google as disconnected when Google revokes the refresh token', async () => {
    google.state.revoked = true;
    // Force a new access token so the revoked refresh token is actually used.
    const range = 'timeMin=2026-12-23T00:00:00Z&timeMax=2026-12-24T00:00:00Z';
    google.state.rejectNextApiCall = true;
    const res = await browser.json(`/api/google/calendar/events?${range}`);
    assert.equal(res.status, 401);

    const me = await browser.json('/api/auth/me');
    assert.equal(me.body.googleLinked, false);

    const sync = await device({});
    assert.equal(sync.body.snapshot.googleLinked, false);
    assert.deepEqual(sync.body.snapshot.events, []);
  });

  it('signs out', async () => {
    assert.equal((await browser.json('/api/auth/logout', { method: 'POST', json: {} })).status, 200);
    assert.equal((await browser.json('/api/state')).status, 401);
  });
});

describe('demo mode', () => {
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    app = await startApp({ DEMO_MODE: 'true' });
  });
  after(async () => {
    await app.close();
  });

  it('works without any Google account', async () => {
    const browser = new Browser(app.base);
    const before = await browser.json('/api/auth/me');
    assert.equal(before.body.demo, true);
    assert.equal(before.body.user, null);

    assert.equal((await browser.request('/auth/google')).headers.get('location'), '/');
    const me = await browser.json('/api/auth/me');
    assert.equal(me.body.user.name, 'Demo User');
    assert.equal(me.body.googleLinked, true);

    const today = new Date();
    const start = new Date(today.getFullYear(), today.getMonth(), today.getDate()).toISOString();
    const end = new Date(today.getFullYear(), today.getMonth(), today.getDate() + 1).toISOString();
    const events = await browser.json(`/api/google/calendar/events?timeMin=${start}&timeMax=${end}`);
    assert.ok(events.body.items.length > 0);

    const lists = await browser.json('/api/google/tasks/lists');
    assert.equal(lists.body.items.length, 1);
  });
});

describe('sign-in when Google keys are missing', () => {
  it('sends the browser back with a clear error instead of a broken Google page', async () => {
    const app = await startApp({});
    try {
      const res = await new Browser(app.base).request('/auth/google');
      assert.equal(res.headers.get('location'), '/?auth_error=not_configured');
    } finally {
      await app.close();
    }
  });
});
