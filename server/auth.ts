import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { Config } from './config';
import { buildAuthUrl, exchangeCode, fetchUserInfo, hasWorkspaceScopes, type Workspace } from './google';
import { RateLimiter, rateLimit } from './ratelimit';
import type { Store, UserRecord } from './store';
import { randomToken, safeEqual } from './util';

export const SESSION_COOKIE = 'nova_session';
const OAUTH_COOKIE = 'nova_oauth';
const SESSION_DAYS = 30;
const DEMO_USER = { id: 'demo', email: 'demo@nova.local', name: 'Demo User' };
/** Where the Android app receives the one-time code (or an error). Fixed: never taken from the request. */
const APP_REDIRECT = 'novahub://auth';
const APP_CODE_TTL_MS = 2 * 60_000;
const MAX_PENDING_APP_CODES = 200;
const BEARER = /^Bearer +([A-Za-z0-9_.-]{1,1024})$/i;
/** base64url of SHA-256(verifier): 32 bytes. */
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/;
/** RFC 7636 code verifier: 43 to 128 unreserved characters. */
const VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/;

/**
 * Secret used to sign session cookies: SESSION_SECRET when it is set, otherwise a random key
 * that is created once and kept in DATA_DIR/secret.key.
 */
export function loadSecret(dataDir: string, sessionSecret = ''): Buffer {
  if (sessionSecret) {
    // Hashing lets any text work as a key and keeps this key apart from other uses of the same text.
    return crypto.createHash('sha256').update(`nova-hub-session:${sessionSecret}`).digest();
  }
  const file = path.join(dataDir, 'secret.key');
  try {
    const hex = fs.readFileSync(file, 'utf8').trim();
    if (hex.length >= 64) return Buffer.from(hex, 'hex');
  } catch {
    // Not created yet.
  }
  fs.mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const secret = crypto.randomBytes(32);
  fs.writeFileSync(file, secret.toString('hex'), { mode: 0o600 });
  return secret;
}

export function signSession(secret: Buffer, userId: string, nowMs = Date.now(), version = 0): string {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, e: Math.floor(nowMs / 1000) + SESSION_DAYS * 86400, sv: version }),
  ).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

/** Returns the user id and session version of a valid, unexpired token (no `sv` means version 0), otherwise null. */
export function verifySessionToken(
  secret: Buffer,
  token: string,
  nowMs = Date.now(),
): { userId: string; version: number } | null {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return null;

  const expected = crypto.createHmac('sha256', secret).update(payload).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: unknown;
      e?: unknown;
      sv?: unknown;
    };
    if (typeof data.u !== 'string' || typeof data.e !== 'number') return null;
    const version = data.sv === undefined ? 0 : data.sv;
    if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return null;
    return data.e * 1000 > nowMs ? { userId: data.u, version } : null;
  } catch {
    return null;
  }
}

/** Returns the user id inside a valid, unexpired session token, otherwise null. */
export function verifySession(secret: Buffer, token: string, nowMs = Date.now()): string | null {
  return verifySessionToken(secret, token, nowMs)?.userId ?? null;
}

function readCookie(req: Request, name: string): string | undefined {
  const header = req.headers.cookie;
  if (!header) return undefined;
  for (const part of header.split(';')) {
    const idx = part.indexOf('=');
    if (idx < 0 || part.slice(0, idx).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return undefined;
    }
  }
  return undefined;
}

export function currentUser(res: Response): UserRecord {
  return res.locals.user as UserRecord;
}

/**
 * The nova_oauth cookie is `state.consent` (browser) or `state.consent.1.<challenge>` (app).
 * `state.consent.1` without a valid challenge still means app mode, but the callback rejects it.
 */
export function parseOauthCookie(raw: string): { state: string; consent: boolean; app: boolean; challenge: string } {
  const [state = '', consent, app, challenge = '', ...rest] = raw.split('.');
  return {
    state,
    consent: consent === '1',
    app: app === '1',
    challenge: rest.length === 0 && CHALLENGE.test(challenge) ? challenge : '',
  };
}

const readOauthCookie = (req: Request) => parseOauthCookie(readCookie(req, OAUTH_COOKIE) ?? '');

/** True for a sign-in request made by the Android app: `?app=1`, or the OAuth cookie that remembers it. */
export function isAppSignIn(req: Request): boolean {
  return req.query.app === '1' || readOauthCookie(req).app;
}

export interface AuthOptions {
  /** How long a one-time app sign-in code works. Default 2 minutes; tests use a short one. */
  appCodeTtlMs?: number;
  /** Limits POST /api/auth/app-exchange. Default 20 per 10 minutes per client address. */
  exchangeLimiter?: RateLimiter;
  /** Clock for the one-time code expiry; tests inject a fake one. */
  now?: () => number;
}

export interface Auth {
  /** Browser pages: /auth/google and /auth/google/callback */
  pages: Router;
  /** JSON: /api/auth/me, /api/auth/logout and /api/auth/app-exchange */
  api: Router;
  requireUser: (req: Request, res: Response, next: NextFunction) => void;
  /** Blocks state-changing requests that come from another website. Bearer-token requests are exempt. */
  csrfGuard: (req: Request, res: Response, next: NextFunction) => void;
}

export function createAuth(
  cfg: Config,
  store: Store,
  workspace: Workspace,
  secret: Buffer,
  options: AuthOptions = {},
): Auth {
  const cookieBase = { httpOnly: true, sameSite: 'lax' as const, secure: cfg.secureCookies };
  const codeTtlMs = options.appCodeTtlMs ?? APP_CODE_TTL_MS;
  const exchangeLimiter = options.exchangeLimiter ?? new RateLimiter(10 * 60_000, 20);
  const clock = options.now ?? Date.now;
  const appCodes = new Map<string, { userId: string; expiresAt: number; challenge: string }>();

  const createAppCode = (userId: string, challenge: string): string => {
    const now = clock();
    for (const [key, entry] of appCodes) {
      if (entry.expiresAt <= now) appCodes.delete(key);
    }
    // Map keeps insertion order, so the oldest codes go first.
    while (appCodes.size >= MAX_PENDING_APP_CODES) {
      const oldest = appCodes.keys().next().value;
      if (oldest === undefined) break;
      appCodes.delete(oldest);
    }
    const code = crypto.randomBytes(32).toString('base64url');
    appCodes.set(code, { userId, expiresAt: now + codeTtlMs, challenge });
    return code;
  };

  /** Single use: the code is gone after the first look, whether the verifier fits or not. */
  const consumeAppCode = (code: string, verifier: string): string | null => {
    const entry = appCodes.get(code);
    if (!entry) return null;
    appCodes.delete(code);
    if (entry.expiresAt <= clock()) return null;
    const expected = crypto.createHash('sha256').update(verifier).digest('base64url');
    return safeEqual(expected, entry.challenge) ? entry.userId : null;
  };

  const emailAllowed = (email: string): boolean =>
    cfg.allowedEmails.length === 0 || cfg.allowedEmails.includes(email.toLowerCase());

  /** A token counts only while its session version is current and the account is still allowed to sign in. */
  const userFromToken = (token: string | undefined): UserRecord | undefined => {
    const session = token ? verifySessionToken(secret, token) : null;
    const user = session ? store.getUser(session.userId) : undefined;
    if (!session || !user || session.version !== (user.sessionVersion ?? 0)) return undefined;
    // Demo accounts are not Google emails, so the list does not apply to them.
    if (!cfg.demoMode && !emailAllowed(user.email)) return undefined;
    return user;
  };

  const cookieUser = (req: Request): UserRecord | undefined => userFromToken(readCookie(req, SESSION_COOKIE));

  const bearerHeader = (req: Request): string | undefined => BEARER.exec(req.get('authorization') ?? '')?.[1];

  const bearerUser = (req: Request): UserRecord | undefined => userFromToken(bearerHeader(req));

  /** Cookie first, then `Authorization: Bearer <session token>`. */
  const sessionUser = (req: Request): UserRecord | undefined => cookieUser(req) ?? bearerUser(req);

  const tokenFor = (user: UserRecord): string => signSession(secret, user.id, Date.now(), user.sessionVersion ?? 0);

  const startSession = (res: Response, user: UserRecord) => {
    res.cookie(SESSION_COOKIE, tokenFor(user), {
      ...cookieBase,
      path: '/',
      maxAge: SESSION_DAYS * 86400 * 1000,
    });
  };

  /** App sign-in finished: hand the app a one-time code instead of a cookie. */
  const finishAppSignIn = (res: Response, userId: string, challenge: string, extra = '') => {
    res.redirect(`${APP_REDIRECT}?code=${createAppCode(userId, challenge)}${extra}`);
  };

  const isAllowed = (profile: { id: string; email: string }): boolean => {
    if (cfg.allowedEmails.length > 0) return emailAllowed(profile.email);
    // No list: the first account that signs in owns this Nova Hub.
    const users = store.listUsers();
    return users.length === 0 || users.some((u) => u.id === profile.id);
  };

  const requireUser: Auth['requireUser'] = (req, res, next) => {
    const user = sessionUser(req);
    if (!user) {
      res.status(401).json({ error: 'Sign in to continue.', code: 'signed_out' });
      return;
    }
    res.locals.user = user;
    next();
  };

  const csrfGuard: Auth['csrfGuard'] = (req, res, next) => {
    if (req.method === 'GET' || req.method === 'HEAD' || req.method === 'OPTIONS') {
      next();
      return;
    }
    const site = req.get('sec-fetch-site');
    // A Bearer header is not sent by the browser on its own, so a website cannot forge it. A valid cookie still counts first.
    if (bearerHeader(req) && !cookieUser(req)) {
      next();
      return;
    }
    if (site && site !== 'same-origin' && site !== 'none') {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }
    next();
  };

  const pages = express.Router();

  pages.get('/google', (req, res) => {
    const appMode = req.query.app === '1';
    const challenge = typeof req.query.challenge === 'string' ? req.query.challenge : '';
    if (appMode && !CHALLENGE.test(challenge)) {
      res.redirect(`${APP_REDIRECT}?error=bad_request`);
      return;
    }
    if (cfg.demoMode) {
      const user = store.getUser(DEMO_USER.id) ?? store.createUser(DEMO_USER);
      if (appMode) {
        finishAppSignIn(res, user.id, challenge);
        return;
      }
      startSession(res, user);
      res.redirect('/');
      return;
    }
    if (!cfg.googleConfigured) {
      res.redirect(appMode ? `${APP_REDIRECT}?error=not_configured` : '/?auth_error=not_configured');
      return;
    }

    const forceConsent = req.query.consent === '1';
    const state = randomToken(24);
    res.cookie(OAUTH_COOKIE, `${state}.${forceConsent ? 1 : 0}${appMode ? `.1.${challenge}` : ''}`, {
      ...cookieBase,
      path: '/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(buildAuthUrl(cfg, state, forceConsent));
  });

  pages.get('/google/callback', async (req, res) => {
    const { state: expectedState, consent, app: appMode, challenge } = readOauthCookie(req);
    const fail = (code: string) => res.redirect(appMode ? `${APP_REDIRECT}?error=${code}` : `/?auth_error=${code}`);
    res.clearCookie(OAUTH_COOKIE, { ...cookieBase, path: '/auth' });

    if (appMode && !challenge) {
      fail('bad_request');
      return;
    }

    if (typeof req.query.error === 'string') {
      fail(req.query.error === 'access_denied' ? 'denied' : 'failed');
      return;
    }

    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    if (!expectedState || !state || !code || !safeEqual(expectedState, state)) {
      fail('state');
      return;
    }

    try {
      const tokens = await exchangeCode(cfg, code);
      const profile = await fetchUserInfo(cfg, tokens.accessToken);
      if (!profile.emailVerified || !isAllowed(profile)) {
        fail('not_allowed');
        return;
      }

      const existing = store.getUser(profile.id) ?? store.createUser(profile);
      const user = store.update(existing.id, (u) => {
        u.email = profile.email;
        u.name = profile.name;
        u.googleScopes = tokens.scopes;
        if (tokens.refreshToken) u.googleRefreshToken = tokens.refreshToken;
      });
      workspace.forget(user.id);
      // Write the Google login to disk right away so it survives a restart.
      store.flush();

      // Google only hands out a refresh token on the first consent, so ask again if we have none.
      if (!user.googleRefreshToken) {
        if (consent) {
          fail('no_refresh_token');
        } else {
          res.redirect(`/auth/google?consent=1${appMode ? `&app=1&challenge=${challenge}` : ''}`);
        }
        return;
      }

      if (appMode) {
        finishAppSignIn(res, user.id, challenge, hasWorkspaceScopes(tokens.scopes) ? '' : '&warning=missing_scopes');
        return;
      }
      startSession(res, user);
      if (!hasWorkspaceScopes(tokens.scopes)) {
        fail('missing_scopes');
        return;
      }
      res.redirect('/');
    } catch (err) {
      console.error('Google sign-in failed:', err instanceof Error ? err.message : err);
      fail('failed');
    }
  });

  const api = express.Router();

  api.get('/me', (req, res) => {
    const user = sessionUser(req);
    res.json({
      user: user ? { id: user.id, name: user.name, email: user.email } : null,
      googleLinked: user ? workspace.isLinked(user) : false,
      googleConfigured: cfg.googleConfigured,
      demo: cfg.demoMode,
      aiBriefing: Boolean(cfg.geminiApiKey),
    });
  });

  api.post('/logout', csrfGuard, (req, res) => {
    const user = sessionUser(req);
    if (user) {
      // Bumping the session version signs this account out on every device, not just this one.
      store.update(user.id, (u) => {
        u.sessionVersion = (u.sessionVersion ?? 0) + 1;
      });
      store.flush();
    }
    res.clearCookie(SESSION_COOKIE, { ...cookieBase, path: '/' });
    res.json({ ok: true });
  });

  // No csrfGuard: the app calls this cross-origin without cookies, and the one-time code is the secret.
  api.post('/app-exchange', rateLimit(exchangeLimiter), express.json({ limit: '4kb' }), (req, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const verifier = typeof req.body?.verifier === 'string' ? req.body.verifier : '';
    const userId =
      code.length > 0 && code.length <= 128 && VERIFIER.test(verifier) ? consumeAppCode(code, verifier) : null;
    const user = userId ? store.getUser(userId) : undefined;
    if (!user) {
      res.status(400).json({ error: 'Sign-in code is invalid or expired. Sign in again.', code: 'invalid_code' });
      return;
    }
    res.json({
      token: tokenFor(user),
      user: { id: user.id, name: user.name, email: user.email },
    });
  });

  // A body that is not valid JSON is just another wrong code.
  api.use('/app-exchange', (err: unknown, _req: Request, res: Response, next: NextFunction) => {
    if ((err as { type?: string })?.type !== 'entity.parse.failed') {
      next(err);
      return;
    }
    res.status(400).json({ error: 'Sign-in code is invalid or expired. Sign in again.', code: 'invalid_code' });
  });

  return { pages, api, requireUser, csrfGuard };
}
