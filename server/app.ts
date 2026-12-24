import express, { type ErrorRequestHandler, type Express } from 'express';
import { createAuth, isAppSignIn, loadSecret } from './auth';
import { BriefingService, type BriefingServiceOptions } from './briefing';
import type { Config } from './config';
import { DemoWorkspace } from './demo';
import { DeviceHub, deviceFirmwareRouter, deviceRouter } from './device';
import { FirmwareStore } from './firmware';
import { GoogleWorkspace, WorkspaceError, type Workspace } from './google';
import { appCors, healthCheck, requestLogger, securityHeaders } from './http';
import { RateLimiter, rateLimit } from './ratelimit';
import { createApiRouter } from './routes';
import { Store } from './store';
import type { WeatherQuery } from './weather';
import type { BriefingWeather } from '../src/types/hub';

export interface LimitSetting {
  windowMs: number;
  max: number;
}

export interface AppLimits {
  /** Sign-in pages (/auth/*). */
  auth: LimitSetting;
  /** The ESP32 check-in. It runs every 5 s (every 1 s while something waits), so this is roomy. */
  sync: LimitSetting;
  /** Everything else the web app calls. */
  api: LimitSetting;
  /** AI briefing: every call may cost money. */
  briefing: LimitSetting;
  /** The Nova's firmware download, counted per device. */
  firmware: LimitSetting;
  /** Swapping an Android sign-in code for a token. */
  appExchange: LimitSetting;
}

export const DEFAULT_LIMITS: AppLimits = {
  auth: { windowMs: 10 * 60_000, max: 30 },
  sync: { windowMs: 60_000, max: 240 },
  api: { windowMs: 60_000, max: 600 },
  briefing: { windowMs: 60_000, max: 6 },
  firmware: { windowMs: 60_000, max: 10 },
  appExchange: { windowMs: 10 * 60_000, max: 20 },
};

export interface AppOptions {
  /** Lets tests swap in a fake Google or fake weather. */
  workspace?: Workspace;
  weather?: (query: WeatherQuery) => Promise<BriefingWeather>;
  /** Adds the web page (Vite in development, the built files in production). */
  mountClient?: (app: Express) => void | Promise<void>;
  /** Receives one line per request (never tokens or query strings). Off when missing. */
  requestLog?: (line: string) => void;
  /** Lets tests give the AI briefing a fake fetch. */
  briefing?: BriefingServiceOptions;
  /** Lets tests use small limits. */
  limits?: Partial<AppLimits>;
  /** How long an Android sign-in code works (default 2 minutes). Tests use a short one. */
  appCodeTtlMs?: number;
  /** Clock for the sign-in code expiry; tests inject a fake one. */
  now?: () => number;
}

const errorHandler: ErrorRequestHandler = (err, _req, res, _next) => {
  if (err instanceof WorkspaceError) {
    res.status(err.status).json({ error: err.message, code: err.code });
    return;
  }
  const type = (err as { type?: string })?.type;
  if (type === 'entity.too.large') {
    res.status(413).json({ error: 'Request is too large.' });
    return;
  }
  if (err instanceof SyntaxError || type === 'entity.parse.failed') {
    res.status(400).json({ error: 'Invalid JSON request body.' });
    return;
  }
  // Client errors raised by middleware (body-parser 415, bad charset, ...) are not server faults.
  const { status, statusCode, expose, message } = (err ?? {}) as Record<string, unknown>;
  const isClientError = (s: unknown): s is number => Number.isInteger(s) && (s as number) >= 400 && (s as number) < 500;
  const clientStatus = [status, statusCode].find(isClientError);
  if (clientStatus) {
    res.status(clientStatus).json({ error: expose === true && typeof message === 'string' ? message : 'Bad request.' });
    return;
  }
  console.error('Unexpected server error:', err);
  res.status(500).json({ error: 'Something went wrong on the server.' });
};

export async function createApp(cfg: Config, options: AppOptions = {}) {
  const store = new Store(cfg.dataDir, { backupKeep: cfg.backupKeep });
  const secret = loadSecret(cfg.dataDir, cfg.sessionSecret);
  const workspace =
    options.workspace ?? (cfg.demoMode ? new DemoWorkspace() : new GoogleWorkspace(cfg, store));
  const firmware = new FirmwareStore(cfg.dataDir);
  const hub = new DeviceHub(store, workspace, options.weather, firmware);
  const briefing = new BriefingService(cfg, options.briefing);
  const limits = { ...DEFAULT_LIMITS, ...options.limits };
  const limiter = (setting: LimitSetting) => new RateLimiter(setting.windowMs, setting.max);
  const auth = createAuth(cfg, store, workspace, secret, {
    appCodeTtlMs: options.appCodeTtlMs,
    now: options.now,
    exchangeLimiter: limiter(limits.appExchange),
  });

  const app = express();
  app.disable('x-powered-by');
  // Behind a reverse proxy, req.ip (used by the rate limits and the log) is the visitor only when this is set.
  if (cfg.trustProxy !== false) app.set('trust proxy', cfg.trustProxy);
  app.use(securityHeaders(cfg));
  app.get('/healthz', healthCheck);
  if (options.requestLog) app.use(requestLogger(options.requestLog));

  app.use(
    '/auth',
    rateLimit(limiter(limits.auth), {
      onLimit: (req, res) =>
        res.redirect(isAppSignIn(req) ? 'novahub://auth?error=rate_limited' : '/?auth_error=rate_limited'),
    }),
    auth.pages,
  );
  app.use(
    '/api/esp32/firmware',
    rateLimit(limiter(limits.api)),
    deviceFirmwareRouter(store, firmware, limiter(limits.firmware)),
  );
  app.use('/api/esp32', rateLimit(limiter(limits.sync)), deviceRouter(hub, store));
  // After the ESP32 routes above: the Nova is not a browser and gets no CORS headers.
  if (cfg.appOrigins.length > 0) app.use('/api', appCors(cfg.appOrigins));
  app.use('/api', rateLimit(limiter(limits.api)));
  app.post(
    '/api/briefing',
    rateLimit(limiter(limits.briefing), { message: 'Too many briefing requests. Wait a minute.' }),
  );
  app.use('/api/auth', auth.api);
  app.use('/api', createApiRouter({ cfg, store, workspace, hub, briefing, auth, firmware }));
  app.use('/api', (_req, res) => {
    res.status(404).json({ error: 'Not found.' });
  });

  await options.mountClient?.(app);
  app.use(errorHandler);

  return { app, store, hub, workspace, briefing, firmware };
}
