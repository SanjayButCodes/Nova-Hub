import fs from 'node:fs';
import { isIP } from 'node:net';
import path from 'node:path';

export interface GoogleEndpoints {
  authUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  calendarApi: string;
  tasksApi: string;
}

export interface Config {
  port: number;
  /** Public address of the server without a trailing slash, e.g. https://nova.example.com */
  appUrl: string;
  /** True when APP_URL is https: cookies get the Secure flag and HSTS is sent. */
  secureCookies: boolean;
  /** Express "trust proxy" value: false, a number of proxy hops, or a list of addresses. */
  trustProxy: boolean | number | string;
  production: boolean;
  demoMode: boolean;
  googleClientId: string;
  googleClientSecret: string;
  googleConfigured: boolean;
  google: GoogleEndpoints;
  allowedEmails: string[];
  geminiApiKey: string;
  geminiModel: string;
  geminiFallbackModel: string;
  /** Signs login cookies. Empty means "use (or create) data/secret.key". */
  sessionSecret: string;
  dataDir: string;
  /** How many dated copies of each user file to keep. 0 turns backups off. */
  backupKeep: number;
  distDir: string;
  /** Exact origins of the Android app's WebView that may call /api with a Bearer token (CORS). */
  appOrigins: string[];
}

export const DEFAULT_APP_ORIGINS = 'https://localhost,capacitor://localhost';

export const GOOGLE_SCOPES = [
  'openid',
  'email',
  'profile',
  'https://www.googleapis.com/auth/calendar.events.readonly',
  'https://www.googleapis.com/auth/tasks',
] as const;

export function loadEnvFile(file = path.resolve(process.cwd(), '.env')): void {
  if (fs.existsSync(file)) process.loadEnvFile(file);
}

/** Reads BACKUP_KEEP (0 to 100). Returns null when it is set but not a whole number in that range. */
export function parseBackupKeep(raw: string | undefined): number | null {
  const text = (raw ?? '').trim();
  if (text === '') return null;
  const n = Number(text);
  return Number.isInteger(n) && n >= 0 && n <= 100 ? n : null;
}

const APP_ORIGIN = /^(?:https?|capacitor):\/\/(?:[a-z0-9.-]+|\[[0-9a-f:]+\])(?::\d{1,5})?$/i;

/**
 * Reads APP_ORIGINS: comma-separated origins (http, https or capacitor scheme, no path).
 * Missing means the Capacitor defaults; an empty value turns app CORS off. Invalid entries are listed, not used.
 */
export function parseAppOrigins(raw: string | undefined): { origins: string[]; invalid: string[] } {
  const origins: string[] = [];
  const invalid: string[] = [];
  for (const part of (raw ?? DEFAULT_APP_ORIGINS).split(',')) {
    const text = part.trim();
    if (!text) continue;
    let origin: string | null = null;
    if (APP_ORIGIN.test(text)) {
      try {
        // URL drops default ports (https://x:443) the way browsers do in the Origin header.
        origin = text.startsWith('capacitor:') ? text.toLowerCase() : new URL(text).origin;
      } catch {
        origin = null;
      }
    }
    if (!origin) invalid.push(text);
    else if (!origins.includes(origin)) origins.push(origin);
  }
  return { origins, invalid };
}

const PROXY_KEYWORDS = new Set(['loopback', 'linklocal', 'uniquelocal']);

/** Reads TRUST_PROXY. Returns null when the text is not understood. */
export function parseTrustProxy(raw: string | undefined): boolean | number | string | null {
  const text = (raw ?? '').trim().toLowerCase();
  if (text === '' || text === 'false' || text === 'no' || text === '0') return false;
  if (text === 'true' || text === 'yes') return 1;
  if (/^\d+$/.test(text)) return Number(text) > 32 ? null : Number(text);

  const parts = text.split(',').map((p) => p.trim());
  const valid = parts.every((p) => PROXY_KEYWORDS.has(p) || isIP(p.split('/')[0]) !== 0);
  return valid ? parts.join(',') : null;
}

export function loadConfig(
  env: NodeJS.ProcessEnv = process.env,
  root: string = process.cwd(),
): Config {
  const port = Number(env.PORT) || 3000;
  const appUrl = new URL(env.APP_URL?.trim() || `http://localhost:${port}`);
  const googleClientId = (env.GOOGLE_CLIENT_ID || '').trim();
  const googleClientSecret = (env.GOOGLE_CLIENT_SECRET || '').trim();

  return {
    port,
    appUrl: appUrl.origin,
    secureCookies: appUrl.protocol === 'https:',
    trustProxy: parseTrustProxy(env.TRUST_PROXY) ?? false,
    production: env.NODE_ENV === 'production' || process.argv.includes('--prod'),
    demoMode: (env.DEMO_MODE || '').trim().toLowerCase() === 'true',
    googleClientId,
    googleClientSecret,
    googleConfigured: Boolean(googleClientId && googleClientSecret),
    google: {
      authUrl: env.GOOGLE_AUTH_URL || 'https://accounts.google.com/o/oauth2/v2/auth',
      tokenUrl: env.GOOGLE_TOKEN_URL || 'https://oauth2.googleapis.com/token',
      userInfoUrl: env.GOOGLE_USERINFO_URL || 'https://openidconnect.googleapis.com/v1/userinfo',
      calendarApi: env.GOOGLE_CALENDAR_API || 'https://www.googleapis.com/calendar/v3',
      tasksApi: env.GOOGLE_TASKS_API || 'https://tasks.googleapis.com/tasks/v1',
    },
    allowedEmails: (env.ALLOWED_EMAILS || '')
      .split(',')
      .map((e) => e.trim().toLowerCase())
      .filter(Boolean),
    geminiApiKey: (env.GEMINI_API_KEY || '').trim(),
    geminiModel: env.GEMINI_MODEL?.trim() || 'gemini-4-hydrogen',
    geminiFallbackModel: env.GEMINI_FALLBACK_MODEL?.trim() || 'gemini-3.5-flash-lite',
    sessionSecret: (env.SESSION_SECRET || '').trim(),
    dataDir: path.resolve(root, env.DATA_DIR?.trim() || 'data'),
    backupKeep: parseBackupKeep(env.BACKUP_KEEP) ?? 10,
    distDir: path.resolve(root, 'dist'),
    appOrigins: parseAppOrigins(env.APP_ORIGINS).origins,
  };
}
