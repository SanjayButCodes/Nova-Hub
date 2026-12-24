import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { after, before, describe, it, mock } from 'node:test';
import { createApp } from './app';
import { parseOauthCookie, signSession } from './auth';
import { loadConfig } from './config';
import { checkEnv } from './env';

const APP_ORIGIN = 'https://localhost';
const SCOPES =
  'openid email profile https://www.googleapis.com/auth/calendar.events.readonly https://www.googleapis.com/auth/tasks';

async function listen(server: http.Server): Promise<string> {
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

/** Just enough of Google's token and userinfo endpoints for one sign-in. */
async function startFakeGoogle() {
  const state = { omitRefreshToken: false };
  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    const send = (status: number, data: unknown) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(data));
    };
    if (req.url === '/token') {
      return new URLSearchParams(raw).get('code') === 'good-code'
        ? send(200, {
            access_token: 'at-1',
            ...(state.omitRefreshToken ? {} : { refresh_token: 'rt-1' }),
            expires_in: 3600,
            scope: SCOPES,
          })
        : send(400, { error: 'invalid_grant' });
    }
    if (req.url === '/userinfo') {
      return send(200, { sub: '42', email: 'owner@example.com', email_verified: true, name: 'Owner' });
    }
    send(404, {});
  });
  const url = await listen(server);
  return { url, state, close: () => new Promise<void>((resolve) => server.close(() => resolve())) };
}

async function startApp(env: Record<string, string>, appCodeTtlMs?: number, limits?: Parameters<typeof createApp>[1]) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-app-auth-'));
  const cfg = loadConfig({ APP_URL: 'http://localhost:3999', DATA_DIR: dataDir, ...env }, dataDir);
  const { app, store } = await createApp(cfg, { appCodeTtlMs, ...limits });
  const server = http.createServer(app);
  const base = await listen(server);
  return {
    base,
    cfg,
    store,
    close: async () => {
      store.flush();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    },
  };
}

const get = (base: string, pathname: string, headers: Record<string, string> = {}) =>
  fetch(base + pathname, { headers, redirect: 'manual' });

const post = (base: string, pathname: string, body: unknown, headers: Record<string, string> = {}) =>
  fetch(base + pathname, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: typeof body === 'string' ? body : JSON.stringify(body),
    redirect: 'manual',
  });

/** A PKCE pair the way the app makes it: random verifier, challenge = base64url(SHA-256(verifier)). */
function pkce(verifier = crypto.randomBytes(32).toString('base64url')) {
  return { verifier, challenge: crypto.createHash('sha256').update(verifier).digest('base64url') };
}

/** Runs the demo app sign-in and returns the one-time code from the novahub:// redirect. */
async function demoCode(base: string, challenge = pkce().challenge): Promise<string> {
  const res = await get(base, `/auth/google?app=1&challenge=${challenge}`);
  assert.equal(res.status, 302);
  assert.equal(res.headers.getSetCookie().length, 0, 'app mode must not set a session cookie');
  const location = new URL(res.headers.get('location') ?? '');
  assert.equal(location.protocol, 'novahub:');
  assert.equal(location.host, 'auth');
  const code = location.searchParams.get('code') ?? '';
  assert.match(code, /^[A-Za-z0-9_-]{43}$/); // 32 random bytes, base64url
  return code;
}

const exchange = (base: string, code: string, verifier: unknown, headers: Record<string, string> = {}) =>
  post(base, '/api/auth/app-exchange', { code, verifier }, headers);

async function demoToken(base: string): Promise<string> {
  const { verifier, challenge } = pkce();
  const res = await exchange(base, await demoCode(base, challenge), verifier);
  assert.equal(res.status, 200);
  return ((await res.json()) as { token: string }).token;
}

describe('app sign-in in demo mode', () => {
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    app = await startApp({ DEMO_MODE: 'true' }, undefined, {
      limits: { auth: { windowMs: 60_000, max: 1000 }, appExchange: { windowMs: 60_000, max: 1000 } },
    });
  });
  after(() => app.close());

  it('redirects to novahub://auth with a code and exchanges it exactly once', async () => {
    const { verifier, challenge } = pkce();
    const code = await demoCode(app.base, challenge);

    const first = await exchange(app.base, code, verifier, { Origin: APP_ORIGIN, 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(first.status, 200);
    assert.equal(first.headers.get('access-control-allow-origin'), APP_ORIGIN);
    const body = (await first.json()) as { token: string; user: { id: string; name: string; email: string } };
    assert.deepEqual(body.user, { id: 'demo', name: 'Demo User', email: 'demo@nova.local' });
    assert.ok(body.token.includes('.'));

    const again = await exchange(app.base, code, verifier);
    assert.equal(again.status, 400);
    assert.equal(((await again.json()) as { code: string }).code, 'invalid_code');
  });

  it('rejects wrong, missing and malformed codes', async () => {
    const { verifier } = pkce();
    const bodies = [{ code: 'nope', verifier }, { verifier }, { code: 5, verifier }, { code: '', verifier }, { code: 'x'.repeat(500), verifier }, [], 'null'];
    for (const body of bodies) {
      const res = await post(app.base, '/api/auth/app-exchange', body);
      assert.equal(res.status, 400, JSON.stringify(body));
      assert.equal(((await res.json()) as { code: string }).code, 'invalid_code');
    }
    const notJson = await fetch(`${app.base}/api/auth/app-exchange`, { method: 'POST', body: 'code=abc' });
    assert.equal(notJson.status, 400);
  });

  it('rejects a wrong verifier and burns the code, so the right verifier fails afterwards', async () => {
    const { verifier, challenge } = pkce();
    const code = await demoCode(app.base, challenge);

    const wrong = await exchange(app.base, code, pkce().verifier);
    assert.equal(wrong.status, 400);
    assert.equal(((await wrong.json()) as { code: string }).code, 'invalid_code');

    const right = await exchange(app.base, code, verifier);
    assert.equal(right.status, 400);
    assert.equal(((await right.json()) as { code: string }).code, 'invalid_code');
  });

  it('rejects a missing or malformed verifier', async () => {
    const { verifier, challenge } = pkce();
    const bad = [undefined, 5, null, '', 'a'.repeat(42), 'a'.repeat(129), `${'a'.repeat(42)}!`, `${'a'.repeat(42)} `, [verifier]];
    for (const value of bad) {
      const res = await exchange(app.base, await demoCode(app.base, challenge), value);
      assert.equal(res.status, 400, JSON.stringify(value));
      assert.equal(((await res.json()) as { code: string }).code, 'invalid_code');
    }
  });

  it('accepts the whole verifier alphabet and length range', async () => {
    for (const verifier of ['A'.repeat(43), `a-._~${'Z9'.repeat(62)}`.slice(0, 128), '0'.repeat(128)]) {
      const { challenge } = pkce(verifier);
      const res = await exchange(app.base, await demoCode(app.base, challenge), verifier);
      assert.equal(res.status, 200, verifier.length.toString());
    }
  });

  it('sends novahub://auth?error=bad_request when the challenge is missing or invalid', async () => {
    const bad = [
      'app=1',
      'app=1&challenge=',
      'app=1&challenge=short',
      `app=1&challenge=${'a'.repeat(42)}`,
      `app=1&challenge=${'a'.repeat(44)}`,
      `app=1&challenge=${'a'.repeat(42)}.`,
      `app=1&challenge=${'a'.repeat(42)}%2B`,
      `app=1&challenge=${'a'.repeat(43)}&challenge=${'b'.repeat(43)}`,
    ];
    for (const query of bad) {
      const res = await get(app.base, `/auth/google?${query}`);
      assert.equal(res.status, 302, query);
      assert.equal(res.headers.get('location'), 'novahub://auth?error=bad_request', query);
      assert.equal(res.headers.getSetCookie().length, 0, query);
    }
    // The browser flow does not use a challenge at all.
    const browser = await get(app.base, '/auth/google?challenge=junk');
    assert.equal(browser.headers.get('location'), '/');
  });

  it('accepts the exchanged token as a Bearer token on a GET and on a state-changing route', async () => {
    const token = await demoToken(app.base);
    const auth = { Authorization: `Bearer ${token}` };

    const me = (await (await get(app.base, '/api/auth/me', auth)).json()) as { user: { id: string } | null };
    assert.equal(me.user?.id, 'demo');

    // Cross-site fetch from the app WebView: no cookies, so csrfGuard lets it through.
    const res = await post(app.base, '/api/device/token', {}, { ...auth, Origin: APP_ORIGIN, 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(res.status, 200);
    assert.ok(((await res.json()) as { deviceToken?: string }).deviceToken);
  });

  it('answers 401 signed_out for an invalid or malformed Bearer header', async () => {
    const headers = [
      'Bearer garbage',
      'Bearer a.b',
      'Bearer a.b.c',
      'Bearer',
      'Bearer ',
      'Basic dXNlcjpwYXNz',
      'Bearer ' + 'x'.repeat(5000),
      'Bearer \u00e9\u00e8',
      'bearer %%%.@@@',
    ];
    const token = await demoToken(app.base);
    headers.push(`Bearer ${token.slice(0, -2)}xx`); // tampered signature
    headers.push(`Bearer ${token.split('.')[0]}.`);
    for (const value of headers) {
      for (const [method, url] of [['GET', '/api/state'], ['POST', '/api/device/token']]) {
        const res = await fetch(app.base + url, { method, headers: { Authorization: value } });
        assert.equal(res.status, 401, `${method} ${url} with ${value.slice(0, 20)}`);
        assert.equal(((await res.json()) as { code: string }).code, 'signed_out');
      }
    }
    const me = (await (await get(app.base, '/api/auth/me', { Authorization: 'Bearer garbage' })).json()) as { user: unknown };
    assert.equal(me.user, null);
  });

  it('rejects an expired token', async () => {
    // Same format as signSession, but already past its expiry.
    const secretFile = fs.readFileSync(path.join(app.cfg.dataDir, 'secret.key'), 'utf8').trim();
    const token = signSession(Buffer.from(secretFile, 'hex'), 'demo', Date.now() - 31 * 86400 * 1000);
    const res = await get(app.base, '/api/state', { Authorization: `Bearer ${token}` });
    assert.equal(res.status, 401);
  });

  it('keeps blocking cross-site requests that rely on the cookie', async () => {
    const start = await get(app.base, '/auth/google');
    assert.equal(start.headers.get('location'), '/');
    const cookie = start.headers.getSetCookie()[0].split(';')[0];

    const blocked = await post(app.base, '/api/device/token', {}, { Cookie: cookie, 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(blocked.status, 403);
    const same = await post(app.base, '/api/device/token', {}, { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' });
    assert.equal(same.status, 200);

    // A Bearer header next to a valid cookie does not lift the check: the cookie is used first.
    const token = await demoToken(app.base);
    const both = await post(app.base, '/api/device/token', {}, { Cookie: cookie, Authorization: `Bearer ${token}`, 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(both.status, 403);
  });

  it('logs out Bearer clients with a plain ok', async () => {
    const token = await demoToken(app.base);
    const res = await post(app.base, '/api/auth/logout', {}, { Authorization: `Bearer ${token}`, Origin: APP_ORIGIN, 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    const crossLogout = await post(app.base, '/api/auth/logout', {}, { 'Sec-Fetch-Site': 'cross-site' });
    assert.equal(crossLogout.status, 403);
  });

  it('does not leak the browser behaviour: normal sign-in still sets the cookie and goes to /', async () => {
    const res = await get(app.base, '/auth/google');
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/');
    assert.match(res.headers.getSetCookie()[0], /^nova_session=/);
  });
});

describe('app sign-in codes', () => {
  it('expire after the TTL (injected clock)', async () => {
    let now = 1_000_000;
    const app = await startApp({ DEMO_MODE: 'true' }, 60_000, { now: () => now });
    try {
      const a = pkce();
      const expiring = await demoCode(app.base, a.challenge);
      const b = pkce();
      const fresh = await demoCode(app.base, b.challenge);

      now += 59_999;
      assert.equal((await exchange(app.base, fresh, b.verifier)).status, 200);

      now += 1; // exactly at the TTL: expired
      const res = await exchange(app.base, expiring, a.verifier);
      assert.equal(res.status, 400);
      assert.equal(((await res.json()) as { code: string }).code, 'invalid_code');
    } finally {
      await app.close();
    }
  });

  it('are rate limited per client on the exchange route', async () => {
    const app = await startApp({ DEMO_MODE: 'true' }, undefined, { limits: { appExchange: { windowMs: 60_000, max: 3 } } });
    try {
      const statuses: number[] = [];
      for (let i = 0; i < 5; i++) statuses.push((await exchange(app.base, 'x', pkce().verifier)).status);
      assert.deepEqual(statuses, [400, 400, 400, 429, 429]);
    } finally {
      await app.close();
    }
  });

  it('only keep the newest 200 pending codes', async () => {
    const app = await startApp({ DEMO_MODE: 'true' }, undefined, { limits: { auth: { windowMs: 60_000, max: 1000 } } });
    try {
      const { verifier, challenge } = pkce();
      const first = await demoCode(app.base, challenge);
      for (let i = 0; i < 200; i++) await demoCode(app.base);
      const res = await exchange(app.base, first, verifier);
      assert.equal(res.status, 400);
    } finally {
      await app.close();
    }
  });
});

/** A token the way signSession makes it, but with any payload (old tokens have no `sv`). */
function forgeToken(secret: Buffer, data: object): string {
  const payload = Buffer.from(JSON.stringify(data)).toString('base64url');
  return `${payload}.${crypto.createHmac('sha256', secret).update(payload).digest('base64url')}`;
}

const readSecret = (dataDir: string) => Buffer.from(fs.readFileSync(path.join(dataDir, 'secret.key'), 'utf8').trim(), 'hex');
const cross = { Origin: APP_ORIGIN, 'Sec-Fetch-Site': 'cross-site' };

describe('session revocation', () => {
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    app = await startApp({ DEMO_MODE: 'true' }, undefined, {
      limits: { auth: { windowMs: 60_000, max: 1000 }, appExchange: { windowMs: 60_000, max: 1000 } },
    });
  });
  after(() => app.close());

  const status = async (token: string, headers: Record<string, string> = {}) =>
    (await get(app.base, '/api/state', { Authorization: `Bearer ${token}`, ...headers })).status;

  it('logout with a Bearer token ends every token of that account, and a new sign-in works', async () => {
    const phone = await demoToken(app.base);
    const tablet = await demoToken(app.base);
    assert.equal(await status(phone), 200);

    const res = await post(app.base, '/api/auth/logout', {}, { Authorization: `Bearer ${phone}`, ...cross });
    assert.equal(res.status, 200);
    assert.deepEqual(await res.json(), { ok: true });
    assert.equal(app.store.getUser('demo')?.sessionVersion, 1);

    assert.equal(await status(phone), 401);
    assert.equal(await status(tablet), 401);
    const me = (await (await get(app.base, '/api/auth/me', { Authorization: `Bearer ${phone}` })).json()) as { user: unknown };
    assert.equal(me.user, null);

    const fresh = await demoToken(app.base);
    assert.equal(await status(fresh), 200);
  });

  it('bumps the version by one and keeps it on disk', async () => {
    const prev = app.store.getUser('demo')?.sessionVersion ?? 0;
    const token = await demoToken(app.base);
    await post(app.base, '/api/auth/logout', {}, { Authorization: `Bearer ${token}`, ...cross });
    assert.equal(app.store.getUser('demo')?.sessionVersion, prev + 1);
    const saved = JSON.parse(fs.readFileSync(path.join(app.cfg.dataDir, 'users', 'demo.json'), 'utf8')) as { sessionVersion: number };
    assert.equal(saved.sessionVersion, prev + 1);
  });

  it('logout with a cookie ends the cookie and the Bearer tokens', async () => {
    const start = await get(app.base, '/auth/google');
    const cookie = start.headers.getSetCookie()[0].split(';')[0];
    const bearer = await demoToken(app.base);
    const same = { Cookie: cookie, 'Sec-Fetch-Site': 'same-origin' };
    assert.equal((await post(app.base, '/api/device/token', {}, same)).status, 200);

    const out = await post(app.base, '/api/auth/logout', {}, same);
    assert.equal(out.status, 200);
    assert.match(out.headers.getSetCookie()[0], /^nova_session=;/);

    assert.equal((await get(app.base, '/api/state', { Cookie: cookie })).status, 401);
    assert.equal(await status(bearer), 401);
  });

  it('logout with an invalid, expired or missing token only answers ok and changes nothing', async () => {
    const token = await demoToken(app.base);
    const secret = readSecret(app.cfg.dataDir);
    const version = app.store.getUser('demo')?.sessionVersion;
    const expired = signSession(secret, 'demo', Date.now() - 31 * 86400 * 1000, version);
    const tampered = `${token.slice(0, -2)}xx`;

    const cases: Record<string, string>[] = [
      { Authorization: `Bearer ${expired}` },
      { Authorization: `Bearer ${tampered}` },
      { Authorization: 'Bearer garbage' },
      { Authorization: `Bearer ${signSession(secret, 'nobody')}` },
      { Cookie: 'nova_session=garbage', 'Sec-Fetch-Site': 'same-origin' },
      { 'Sec-Fetch-Site': 'same-origin' },
    ];
    for (const headers of cases) {
      const res = await post(app.base, '/api/auth/logout', {}, { ...cross, ...headers });
      assert.equal(res.status, 200, JSON.stringify(headers));
      assert.deepEqual(await res.json(), { ok: true });
    }
    assert.equal(app.store.getUser('demo')?.sessionVersion, version);
    assert.equal(await status(token), 200);
  });

  it('treats a token without sv as version 0 and rejects any other version', async () => {
    const secret = readSecret(app.cfg.dataDir);
    const e = Math.floor(Date.now() / 1000) + 3600;
    const version = app.store.getUser('demo')?.sessionVersion ?? 0;
    assert.ok(version > 0, 'earlier tests have signed the demo user out');

    assert.equal(await status(forgeToken(secret, { u: 'demo', e })), 401); // old token, version 0 is stale now
    assert.equal(await status(forgeToken(secret, { u: 'demo', e, sv: version })), 200);
    for (const sv of [version - 1, version + 1, -1, 1.5, '1', null, {}]) {
      assert.equal(await status(forgeToken(secret, { u: 'demo', e, sv })), 401, JSON.stringify(sv));
    }

    // A user that was never signed out has version 0, which an old token still matches.
    app.store.update('demo', (u) => {
      delete u.sessionVersion;
    });
    assert.equal(await status(forgeToken(secret, { u: 'demo', e })), 200);
    assert.equal(await status(forgeToken(secret, { u: 'demo', e, sv: 0 })), 200);
    assert.equal(await status(forgeToken(secret, { u: 'demo', e, sv: 1 })), 401);
  });

  it('accepts a valid Bearer token next to an invalid or stale cookie', async () => {
    const token = await demoToken(app.base);
    const stale = signSession(readSecret(app.cfg.dataDir), 'demo', Date.now(), 999);
    for (const cookie of ['nova_session=garbage', 'nova_session=', `nova_session=${stale}`]) {
      assert.equal(await status(token, { Cookie: cookie }), 200, cookie);
      // No valid cookie, so the Bearer header is what counts and csrfGuard lets the cross-site call through.
      const res = await post(app.base, '/api/device/token', {}, { Authorization: `Bearer ${token}`, Cookie: cookie, ...cross });
      assert.equal(res.status, 200, cookie);
    }
    // An invalid cookie alone is just signed out.
    assert.equal((await get(app.base, '/api/state', { Cookie: 'nova_session=garbage' })).status, 401);
  });
});

describe('app sign-in with Google', () => {
  let google: Awaited<ReturnType<typeof startFakeGoogle>>;
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    google = await startFakeGoogle();
    app = await startApp({
      GOOGLE_CLIENT_ID: 'client-id',
      GOOGLE_CLIENT_SECRET: 'client-secret',
      GOOGLE_AUTH_URL: `${google.url}/auth`,
      GOOGLE_TOKEN_URL: `${google.url}/token`,
      GOOGLE_USERINFO_URL: `${google.url}/userinfo`,
    }, undefined, { limits: { auth: { windowMs: 60_000, max: 1000 }, appExchange: { windowMs: 60_000, max: 1000 } } });
  });
  after(async () => {
    await app.close();
    await google.close();
  });

  const begin = async (query?: string) => {
    const { challenge } = pkce();
    const res = await get(app.base, `/auth/google?${query ?? `app=1&challenge=${challenge}`}`);
    assert.equal(res.status, 302);
    const oauth = res.headers.getSetCookie().find((c) => c.startsWith('nova_oauth='))?.split(';')[0] ?? '';
    const state = new URL(res.headers.get('location') ?? '', 'http://x').searchParams.get('state') ?? '';
    return { oauth, state, challenge };
  };

  const appSignIn = async (verifier: string) => {
    const { challenge } = pkce(verifier);
    const { oauth, state } = await begin(`app=1&challenge=${challenge}`);
    const res = await get(app.base, `/auth/google/callback?code=good-code&state=${state}`, { Cookie: oauth });
    const location = new URL(res.headers.get('location') ?? '');
    assert.equal(location.protocol, 'novahub:');
    return location.searchParams.get('code') ?? '';
  };

  it('remembers app mode and the challenge in the OAuth cookie and redirects to novahub:// with a code', async () => {
    const { verifier, challenge } = pkce();
    const { oauth, state } = await begin(`app=1&challenge=${challenge}`);
    assert.match(oauth, new RegExp(`^nova_oauth=[^.]+\\.0\\.1\\.${challenge}$`));

    const res = await get(app.base, `/auth/google/callback?code=good-code&state=${state}`, { Cookie: oauth });
    assert.equal(res.status, 302);
    assert.ok(!res.headers.getSetCookie().some((c) => c.startsWith('nova_session=')));
    const location = new URL(res.headers.get('location') ?? '');
    assert.equal(location.protocol, 'novahub:');
    const code = location.searchParams.get('code') ?? '';

    // The code is useless without the verifier that made the challenge.
    assert.equal((await exchange(app.base, code, pkce().verifier)).status, 400);
    const retry = await exchange(app.base, code, verifier);
    assert.equal(retry.status, 400, 'the wrong guess burned the code');

    const exchanged = await exchange(app.base, await appSignIn(verifier), verifier);
    const body = (await exchanged.json()) as { token: string; user: { id: string; email: string } };
    assert.equal(body.user.email, 'owner@example.com');
    const me = (await (await get(app.base, '/api/auth/me', { Authorization: `Bearer ${body.token}` })).json()) as {
      user: { id: string } | null;
      googleLinked: boolean;
    };
    assert.equal(me.user?.id, '42');
    assert.equal(me.googleLinked, true);
  });

  it('refuses to start an app sign-in without a valid challenge', async () => {
    for (const query of ['app=1', 'app=1&challenge=', `app=1&challenge=${'a'.repeat(44)}`, 'app=1&challenge=a.b']) {
      const res = await get(app.base, `/auth/google?${query}`);
      assert.equal(res.headers.get('location'), 'novahub://auth?error=bad_request', query);
      assert.equal(res.headers.getSetCookie().length, 0, query);
    }
  });

  it('answers bad_request at the callback when the cookie has no valid challenge', async () => {
    const { state } = await begin(`app=1&challenge=${pkce().challenge}`);
    for (const cookie of [`${state}.0.1`, `${state}.0.1.`, `${state}.0.1.short`, `${state}.0.1.${'a'.repeat(43)}.extra`]) {
      const res = await get(app.base, `/auth/google/callback?code=good-code&state=${state}`, { Cookie: `nova_oauth=${cookie}` });
      assert.equal(res.headers.get('location'), 'novahub://auth?error=bad_request', cookie);
      assert.ok(!res.headers.getSetCookie().some((c) => c.startsWith('nova_session=')));
    }
  });

  it('keeps the challenge through the consent bounce', async () => {
    // Google sends no refresh token and Nova has none stored: the callback asks again with consent=1.
    app.store.update('42', (u) => {
      u.googleRefreshToken = null;
    });
    google.state.omitRefreshToken = true;
    const { verifier, challenge } = pkce();
    const first = await begin(`app=1&challenge=${challenge}`);
    const bounce = await get(app.base, `/auth/google/callback?code=good-code&state=${first.state}`, { Cookie: first.oauth });
    assert.equal(bounce.headers.get('location'), `/auth/google?consent=1&app=1&challenge=${challenge}`);

    google.state.omitRefreshToken = false;
    const second = await get(app.base, bounce.headers.get('location') ?? '');
    const oauth = second.headers.getSetCookie().find((c) => c.startsWith('nova_oauth='))?.split(';')[0] ?? '';
    assert.match(oauth, new RegExp(`^nova_oauth=[^.]+\\.1\\.1\\.${challenge}$`));
    const state = new URL(second.headers.get('location') ?? '').searchParams.get('state') ?? '';

    const done = await get(app.base, `/auth/google/callback?code=good-code&state=${state}`, { Cookie: oauth });
    const code = new URL(done.headers.get('location') ?? '').searchParams.get('code') ?? '';
    assert.equal((await exchange(app.base, code, verifier)).status, 200);
  });

  it('does not bounce a bare consent=1 request into app mode', async () => {
    const res = await get(app.base, '/auth/google?consent=1');
    const oauth = res.headers.getSetCookie().find((c) => c.startsWith('nova_oauth='))?.split(';')[0] ?? '';
    assert.match(oauth, /^nova_oauth=[^.]+\.1$/);
  });

  it('reports failures as novahub://auth?error=...', async () => {
    const { oauth, state } = await begin(`app=1&consent=1&challenge=${pkce().challenge}`);
    assert.match(oauth, /\.1\.1\.[A-Za-z0-9_-]{43}$/);

    const wrongState = await get(app.base, '/auth/google/callback?code=good-code&state=forged', { Cookie: oauth });
    assert.equal(wrongState.headers.get('location'), 'novahub://auth?error=state');

    const denied = await get(app.base, '/auth/google/callback?error=access_denied', { Cookie: oauth });
    assert.equal(denied.headers.get('location'), 'novahub://auth?error=denied');

    const badCode = await get(app.base, `/auth/google/callback?code=bad&state=${state}`, { Cookie: oauth });
    assert.equal(badCode.headers.get('location'), 'novahub://auth?error=failed');
  });

  it('keeps the browser flow and old two-part cookies exactly as before', async () => {
    const { oauth, state } = await begin('consent=0');
    assert.match(oauth, /^nova_oauth=[^.]+\.0$/);
    const denied = await get(app.base, '/auth/google/callback?error=access_denied', { Cookie: oauth });
    assert.equal(denied.headers.get('location'), '/?auth_error=denied');

    const legacy = `nova_oauth=${state}.0`;
    const ok = await get(app.base, `/auth/google/callback?code=good-code&state=${state}`, { Cookie: legacy });
    assert.equal(ok.headers.get('location'), '/');
    assert.ok(ok.headers.getSetCookie().some((c) => c.startsWith('nova_session=')));
  });

  it('is not open to a redirect target chosen by the request', async () => {
    const res = await get(app.base, '/auth/google/callback?error=x&state=y&redirect=https://evil.example&app=https://evil.example', {
      Cookie: `nova_oauth=abc.0.1.${pkce().challenge}`,
    });
    assert.equal(res.headers.get('location'), 'novahub://auth?error=failed');
  });

  it('rejects a token once the account is no longer in ALLOWED_EMAILS, and blocks a new sign-in', async () => {
    const { verifier } = pkce();
    const exchanged = await exchange(app.base, await appSignIn(verifier), verifier);
    const { token } = (await exchanged.json()) as { token: string };
    const auth = { Authorization: `Bearer ${token}` };
    const state = async () => (await get(app.base, '/api/state', auth)).status;
    assert.equal(await state(), 200);

    try {
      app.cfg.allowedEmails.push('someone.else@example.com');
      assert.equal(await state(), 401);
      const me = (await (await get(app.base, '/api/auth/me', auth)).json()) as { user: unknown };
      assert.equal(me.user, null);

      const { challenge } = pkce();
      const begun = await begin(`app=1&challenge=${challenge}`);
      const blocked = await get(app.base, `/auth/google/callback?code=good-code&state=${begun.state}`, { Cookie: begun.oauth });
      assert.equal(blocked.headers.get('location'), 'novahub://auth?error=not_allowed');

      app.cfg.allowedEmails.push('owner@example.com');
      assert.equal(await state(), 200);
    } finally {
      app.cfg.allowedEmails.length = 0;
    }
    assert.equal(await state(), 200);
  });
});

describe('OAuth cookie format', () => {
  const challenge = 'A'.repeat(43);

  it('reads browser, legacy app and app-with-challenge cookies', () => {
    assert.deepEqual(parseOauthCookie('st.0'), { state: 'st', consent: false, app: false, challenge: '' });
    assert.deepEqual(parseOauthCookie('st.1'), { state: 'st', consent: true, app: false, challenge: '' });
    assert.deepEqual(parseOauthCookie('st.0.1'), { state: 'st', consent: false, app: true, challenge: '' });
    assert.deepEqual(parseOauthCookie(`st.1.1.${challenge}`), { state: 'st', consent: true, app: true, challenge });
    assert.deepEqual(parseOauthCookie(`st.0.1.${challenge}`), { state: 'st', consent: false, app: true, challenge });
  });

  it('drops a challenge that is the wrong shape or has extra parts', () => {
    for (const bad of ['', 'short', 'A'.repeat(42), 'A'.repeat(44), `${'A'.repeat(42)}+`, `${challenge}.x`]) {
      assert.equal(parseOauthCookie(`st.0.1.${bad}`).challenge, '', bad);
    }
    assert.deepEqual(parseOauthCookie(''), { state: '', consent: false, app: false, challenge: '' });
  });
});

describe('app sign-in rate limit redirect', () => {
  it('goes to novahub:// for app requests and to / for the browser', async () => {
    const app = await startApp({ DEMO_MODE: 'true' }, undefined, { limits: { auth: { windowMs: 60_000, max: 1 } } });
    try {
      await get(app.base, '/auth/google?app=1');
      const appLimited = await get(app.base, '/auth/google?app=1');
      assert.equal(appLimited.headers.get('location'), 'novahub://auth?error=rate_limited');
      const cookieLimited = await get(app.base, '/auth/google/callback', { Cookie: 'nova_oauth=abc.0.1' });
      assert.equal(cookieLimited.headers.get('location'), 'novahub://auth?error=rate_limited');
      const browser = await get(app.base, '/auth/google');
      assert.equal(browser.headers.get('location'), '/?auth_error=rate_limited');
    } finally {
      await app.close();
    }
  });
});

describe('CORS for the app', () => {
  let app: Awaited<ReturnType<typeof startApp>>;

  before(async () => {
    app = await startApp({ DEMO_MODE: 'true', APP_ORIGINS: 'https://localhost, capacitor://localhost' });
  });
  after(() => app.close());

  it('adds Vary: Origin to every /api answer, also for a disallowed origin or none', async () => {
    for (const origin of ['https://evil.example', 'null', undefined]) {
      const res = await get(app.base, '/api/auth/me', origin ? { Origin: origin } : {});
      assert.match(res.headers.get('vary') ?? '', /Origin/, String(origin));
      assert.equal(res.headers.get('access-control-allow-origin'), null, String(origin));
    }
    const unauthorized = await get(app.base, '/api/state', { Origin: 'https://evil.example' });
    assert.equal(unauthorized.status, 401);
    assert.match(unauthorized.headers.get('vary') ?? '', /Origin/);
    const unknown = await get(app.base, '/api/nope', { Origin: 'https://evil.example', Authorization: `Bearer ${await demoToken(app.base)}` });
    assert.equal(unknown.status, 404);
    assert.match(unknown.headers.get('vary') ?? '', /Origin/);
  });

  it('keeps /api/esp32/sync device-only: 401 without a device token and no CORS headers', async () => {
    const none = await post(app.base, '/api/esp32/sync', {}, { Origin: APP_ORIGIN });
    assert.equal(none.status, 401);
    assert.equal(none.headers.get('access-control-allow-origin'), null);
    // A browser session token is not a device token.
    const token = await demoToken(app.base);
    const bearer = await post(app.base, '/api/esp32/sync', {}, { Origin: APP_ORIGIN, Authorization: `Bearer ${token}` });
    assert.equal(bearer.status, 401);
    assert.equal(bearer.headers.get('access-control-allow-origin'), null);
  });

  it('answers body-parser client errors on the exchange route as 4xx JSON, not 500', async () => {
    const logged = mock.method(console, 'error', () => undefined);
    try {
      const charset = await fetch(`${app.base}/api/auth/app-exchange`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=latin1' },
        body: JSON.stringify({ code: 'x', verifier: 'y' }),
      });
      assert.equal(charset.status, 415);
      assert.ok(typeof ((await charset.json()) as { error: unknown }).error === 'string');

      const big = await post(app.base, '/api/auth/app-exchange', { code: 'x'.repeat(10_000) });
      assert.equal(big.status, 413);

      const broken = await post(app.base, '/api/auth/app-exchange', '{not json');
      assert.equal(broken.status, 400);
      assert.equal(((await broken.json()) as { code: string }).code, 'invalid_code');
      assert.equal(logged.mock.callCount(), 0);
    } finally {
      logged.mock.restore();
    }
  });

  it('answers client errors from middleware elsewhere in /api with their own status', async () => {
    const token = await demoToken(app.base);
    const logged = mock.method(console, 'error', () => undefined);
    try {
      const res = await fetch(`${app.base}/api/device/token`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=latin1', Authorization: `Bearer ${token}` },
        body: '{}',
      });
      assert.equal(res.status, 415);
      assert.ok(typeof ((await res.json()) as { error: unknown }).error === 'string');
      assert.equal(logged.mock.callCount(), 0);
    } finally {
      logged.mock.restore();
    }
  });

  it('adds headers for an allowed origin and never uses *, credentials or a second origin', async () => {
    for (const origin of ['https://localhost', 'capacitor://localhost']) {
      const res = await get(app.base, '/api/auth/me', { Origin: origin });
      assert.equal(res.status, 200);
      assert.equal(res.headers.get('access-control-allow-origin'), origin);
      assert.match(res.headers.get('vary') ?? '', /Origin/);
      assert.equal(res.headers.get('access-control-allow-credentials'), null);
      assert.equal(res.headers.get('access-control-allow-headers'), 'Authorization, Content-Type');
      assert.equal(res.headers.get('access-control-allow-methods'), 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
  });

  it('answers the preflight with 204 and no body', async () => {
    const res = await fetch(`${app.base}/api/state`, {
      method: 'OPTIONS',
      headers: {
        Origin: APP_ORIGIN,
        'Access-Control-Request-Method': 'PUT',
        'Access-Control-Request-Headers': 'authorization,content-type',
      },
    });
    assert.equal(res.status, 204);
    assert.equal(res.headers.get('access-control-allow-origin'), APP_ORIGIN);
    assert.equal(res.headers.get('access-control-max-age'), '600');
    assert.equal(res.headers.get('access-control-allow-credentials'), null);
    assert.equal(await res.text(), '');
  });

  it('adds nothing for other origins, a missing origin or a lookalike', async () => {
    for (const origin of ['https://evil.example', 'http://localhost', 'https://localhost.evil.example', 'https://localhost:8443', 'null', '*']) {
      const res = await get(app.base, '/api/auth/me', { Origin: origin });
      assert.equal(res.headers.get('access-control-allow-origin'), null, origin);
      assert.equal(res.headers.get('access-control-allow-headers'), null, origin);
      const preflight = await fetch(`${app.base}/api/state`, { method: 'OPTIONS', headers: { Origin: origin } });
      assert.notEqual(preflight.status, 204, origin);
      assert.equal(preflight.headers.get('access-control-allow-origin'), null, origin);
    }
    const none = await get(app.base, '/api/auth/me');
    assert.equal(none.headers.get('access-control-allow-origin'), null);
  });

  it('also covers errors (401) so the app can read them', async () => {
    const res = await get(app.base, '/api/state', { Origin: APP_ORIGIN });
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('access-control-allow-origin'), APP_ORIGIN);
  });

  it('does not touch the ESP32 device endpoints or the page routes', async () => {
    const sync = await fetch(`${app.base}/api/esp32/sync`, { method: 'OPTIONS', headers: { Origin: APP_ORIGIN } });
    assert.equal(sync.headers.get('access-control-allow-origin'), null);
    const synced = await post(app.base, '/api/esp32/sync', {}, { Origin: APP_ORIGIN });
    assert.equal(synced.headers.get('access-control-allow-origin'), null);
    const page = await get(app.base, '/auth/google', { Origin: APP_ORIGIN });
    assert.equal(page.headers.get('access-control-allow-origin'), null);
    const health = await get(app.base, '/healthz', { Origin: APP_ORIGIN });
    assert.equal(health.headers.get('access-control-allow-origin'), null);
  });

  it('is off when APP_ORIGINS is empty', async () => {
    const off = await startApp({ DEMO_MODE: 'true', APP_ORIGINS: '' });
    try {
      assert.deepEqual(off.cfg.appOrigins, []);
      const res = await get(off.base, '/api/auth/me', { Origin: APP_ORIGIN });
      assert.equal(res.headers.get('access-control-allow-origin'), null);
    } finally {
      await off.close();
    }
  });

  it('uses the Capacitor defaults when APP_ORIGINS is not set', async () => {
    const def = await startApp({ DEMO_MODE: 'true' });
    try {
      assert.deepEqual(def.cfg.appOrigins, ['https://localhost', 'capacitor://localhost']);
    } finally {
      await def.close();
    }
  });
});

describe('request log', () => {
  it('never contains the token, the code or the query string', async () => {
    const lines: string[] = [];
    const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nova-app-log-'));
    const cfg = loadConfig({ APP_URL: 'http://localhost:3999', DATA_DIR: dataDir, DEMO_MODE: 'true' }, dataDir);
    const { app, store } = await createApp(cfg, { requestLog: (line) => lines.push(line) });
    const server = http.createServer(app);
    const base = await listen(server);
    try {
      const { verifier, challenge } = pkce();
      const code = await demoCode(base, challenge);
      await post(base, '/api/auth/app-exchange', { code: 'wrong-code-123', verifier });
      await get(base, '/api/state?code=secret-query', { Authorization: 'Bearer secret-bearer-value' });
      await exchange(base, code, verifier);
      assert.ok(lines.length > 0);
      const text = lines.join('\n');
      for (const secret of [code, verifier, challenge, 'wrong-code-123', 'secret-query', 'secret-bearer-value']) {
        assert.ok(!text.includes(secret), `log leaked ${secret}`);
      }
    } finally {
      store.flush();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      fs.rmSync(dataDir, { recursive: true, force: true });
    }
  });
});

describe('APP_ORIGINS in the config', () => {
  const origins = (raw: string | undefined) => loadConfig({ APP_ORIGINS: raw }, '/tmp').appOrigins;

  it('has Capacitor defaults, can be turned off and normalises entries', () => {
    assert.deepEqual(origins(undefined), ['https://localhost', 'capacitor://localhost']);
    assert.deepEqual(origins(''), []);
    assert.deepEqual(origins('  '), []);
    assert.deepEqual(origins('https://Localhost:443, http://10.0.2.2:5173,capacitor://localhost,https://localhost'), [
      'https://localhost',
      'http://10.0.2.2:5173',
      'capacitor://localhost',
    ]);
  });

  it('ignores invalid entries and checkEnv names them', () => {
    const raw = 'https://ok.example,*,https://x.example/path,ftp://x.example,localhost,https://u@x.example,https://x.example/';
    assert.deepEqual(origins(raw), ['https://ok.example']);
    const report = checkEnv({ APP_ORIGINS: raw, GEMINI_API_KEY: 'k' });
    assert.equal(report.errors.length, 1);
    assert.match(report.errors[0], /APP_ORIGINS has entries that are not origins: \*, https:\/\/x\.example\/path, ftp:\/\/x\.example, localhost/);
    assert.deepEqual(checkEnv({ APP_ORIGINS: '', GEMINI_API_KEY: 'k' }).errors, []);
    assert.deepEqual(checkEnv({ GEMINI_API_KEY: 'k' }).errors, []);
  });

  it('warns (never errors) about plain http app origins outside localhost in production', () => {
    const env = { GEMINI_API_KEY: 'k', APP_ORIGINS: 'https://localhost,http://10.0.2.2:5173,http://localhost:5173,http://[::1]:5173,http://app.example.com' };
    const prod = checkEnv(env, true);
    assert.deepEqual(prod.errors, []);
    const warning = prod.warnings.filter((w) => w.startsWith('APP_ORIGINS has plain http origins'));
    assert.equal(warning.length, 1);
    assert.match(warning[0], /http:\/\/10\.0\.2\.2:5173, http:\/\/app\.example\.com/);
    assert.doesNotMatch(warning[0], /http:\/\/localhost|::1/);

    assert.ok(!checkEnv(env, false).warnings.some((w) => w.startsWith('APP_ORIGINS has plain http')));
    const safe = checkEnv({ GEMINI_API_KEY: 'k', APP_ORIGINS: 'https://localhost,capacitor://localhost,http://localhost:5173' }, true);
    assert.ok(!safe.warnings.some((w) => w.startsWith('APP_ORIGINS has plain http')));
  });
});
