import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response, type Router } from 'express';
import type { Config } from './config';
import { buildAuthUrl, exchangeCode, fetchUserInfo, hasWorkspaceScopes, type Workspace } from './google';
import type { Store, UserRecord } from './store';
import { randomToken, safeEqual } from './util';

export const SESSION_COOKIE = 'nova_session';
const OAUTH_COOKIE = 'nova_oauth';
const SESSION_DAYS = 30;
const DEMO_USER = { id: 'demo', email: 'demo@nova.local', name: 'Demo User' };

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

export function signSession(secret: Buffer, userId: string, nowMs = Date.now()): string {
  const payload = Buffer.from(
    JSON.stringify({ u: userId, e: Math.floor(nowMs / 1000) + SESSION_DAYS * 86400 }),
  ).toString('base64url');
  const mac = crypto.createHmac('sha256', secret).update(payload).digest('base64url');
  return `${payload}.${mac}`;
}

/** Returns the user id inside a valid, unexpired session token, otherwise null. */
export function verifySession(secret: Buffer, token: string, nowMs = Date.now()): string | null {
  const [payload, mac, extra] = token.split('.');
  if (!payload || !mac || extra !== undefined) return null;

  const expected = crypto.createHmac('sha256', secret).update(payload).digest();
  const given = Buffer.from(mac, 'base64url');
  if (given.length !== expected.length || !crypto.timingSafeEqual(given, expected)) return null;

  try {
    const data = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      u?: unknown;
      e?: unknown;
    };
    if (typeof data.u !== 'string' || typeof data.e !== 'number') return null;
    return data.e * 1000 > nowMs ? data.u : null;
  } catch {
    return null;
  }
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

export interface Auth {
  /** Browser pages: /auth/google and /auth/google/callback */
  pages: Router;
  /** JSON: /api/auth/me and /api/auth/logout */
  api: Router;
  requireUser: (req: Request, res: Response, next: NextFunction) => void;
  /** Blocks state-changing requests that come from another website. */
  csrfGuard: (req: Request, res: Response, next: NextFunction) => void;
}

export function createAuth(cfg: Config, store: Store, workspace: Workspace, secret: Buffer): Auth {
  const cookieBase = { httpOnly: true, sameSite: 'lax' as const, secure: cfg.secureCookies };

  const sessionUser = (req: Request): UserRecord | undefined => {
    const token = readCookie(req, SESSION_COOKIE);
    const id = token ? verifySession(secret, token) : null;
    return id ? store.getUser(id) : undefined;
  };

  const startSession = (res: Response, userId: string) => {
    res.cookie(SESSION_COOKIE, signSession(secret, userId), {
      ...cookieBase,
      path: '/',
      maxAge: SESSION_DAYS * 86400 * 1000,
    });
  };

  const isAllowed = (profile: { id: string; email: string }): boolean => {
    if (cfg.allowedEmails.length > 0) return cfg.allowedEmails.includes(profile.email);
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
    if (site && site !== 'same-origin' && site !== 'none') {
      res.status(403).json({ error: 'Cross-site request blocked.' });
      return;
    }
    next();
  };

  const pages = express.Router();

  pages.get('/google', (req, res) => {
    if (cfg.demoMode) {
      const user = store.getUser(DEMO_USER.id) ?? store.createUser(DEMO_USER);
      startSession(res, user.id);
      res.redirect('/');
      return;
    }
    if (!cfg.googleConfigured) {
      res.redirect('/?auth_error=not_configured');
      return;
    }

    const forceConsent = req.query.consent === '1';
    const state = randomToken(24);
    res.cookie(OAUTH_COOKIE, `${state}.${forceConsent ? 1 : 0}`, {
      ...cookieBase,
      path: '/auth',
      maxAge: 10 * 60 * 1000,
    });
    res.redirect(buildAuthUrl(cfg, state, forceConsent));
  });

  pages.get('/google/callback', async (req, res) => {
    const fail = (code: string) => res.redirect(`/?auth_error=${code}`);
    res.clearCookie(OAUTH_COOKIE, { ...cookieBase, path: '/auth' });

    if (typeof req.query.error === 'string') {
      fail(req.query.error === 'access_denied' ? 'denied' : 'failed');
      return;
    }

    const [expectedState, consentFlag] = (readCookie(req, OAUTH_COOKIE) ?? '').split('.');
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
        if (consentFlag === '1') {
          fail('no_refresh_token');
        } else {
          res.redirect('/auth/google?consent=1');
        }
        return;
      }

      startSession(res, user.id);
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

  api.post('/logout', csrfGuard, (_req, res) => {
    res.clearCookie(SESSION_COOKIE, { ...cookieBase, path: '/' });
    res.json({ ok: true });
  });

  return { pages, api, requireUser, csrfGuard };
}
