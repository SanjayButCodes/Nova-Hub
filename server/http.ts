import type { RequestHandler } from 'express';
import type { Config } from './config';

const HSTS = 'max-age=15552000';

/** The Vite build loads only its own scripts; Google Fonts is the one outside host the page uses. */
export function contentSecurityPolicy(): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    'font-src https://fonts.gstatic.com',
    "img-src 'self' data: blob:",
    "media-src 'self' data: blob:",
    "connect-src 'self'",
    "worker-src 'self'",
    "manifest-src 'self'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "base-uri 'self'",
  ].join('; ');
}

export function securityHeaders(cfg: Pick<Config, 'production' | 'secureCookies'>): RequestHandler {
  const csp = contentSecurityPolicy();

  return (req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'same-origin');
    res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
    // The web app asks for the location of the weather; everything else stays off.
    res.setHeader('Permissions-Policy', 'geolocation=(self), camera=(), microphone=(), payment=(), usb=()');
    // The dev server needs inline scripts for hot reload, so only lock this down in production.
    if (cfg.production) res.setHeader('Content-Security-Policy', csp);
    // Browsers ignore HSTS over plain http, but sending it only for an https APP_URL keeps local setups clean.
    if (cfg.secureCookies) res.setHeader('Strict-Transport-Security', HSTS);
    if (req.path.startsWith('/api/') || req.path.startsWith('/auth/') || req.path === '/healthz') {
      res.setHeader('Cache-Control', 'no-store');
    }
    next();
  };
}

/**
 * CORS for the Android app's WebView (mount on /api). Only exact origins from APP_ORIGINS get headers.
 * No credentials header: the app signs in with a Bearer token, never with cookies.
 */
export function appCors(origins: readonly string[]): RequestHandler {
  const allowed = new Set(origins);
  return (req, res, next) => {
    // The answer depends on Origin even when no headers are added, so caches must key on it.
    res.vary('Origin');
    const origin = req.get('origin');
    // The ESP32 device endpoints are not for browsers.
    if (!origin || !allowed.has(origin) || req.path === '/esp32' || req.path.startsWith('/esp32/')) {
      next();
      return;
    }
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Max-Age', '600');
    // Lets the app read how long to wait after a 429.
    res.setHeader('Access-Control-Expose-Headers', 'Retry-After');
    // securityHeaders sends no Cross-Origin-Resource-Policy today; this keeps a future same-origin value from blocking the app.
    if (res.getHeader('Cross-Origin-Resource-Policy')) res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  };
}

/** GET /healthz for load balancers and Docker. No login, no secrets. */
export const healthCheck: RequestHandler = (_req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ status: 'ok', uptimeSeconds: Math.round(process.uptime()) });
};

/**
 * One line per request: time, method, path, status, duration, client address.
 * It logs `req.path` only, because the query string carries the Google sign-in code and `Authorization` is never read.
 * The Nova's regular check-ins, health checks and normal page loads stay quiet unless they fail.
 */
export function requestLogger(log: (line: string) => void): RequestHandler {
  return (req, res, next) => {
    const started = process.hrtime.bigint();
    // Read now: once a mounted router has answered, Express leaves `req.url` cut down to the part after the mount point.
    const path = req.path;
    res.on('finish', () => {
      const failed = res.statusCode >= 400;
      const routine =
        path === '/healthz' ||
        path === '/api/esp32/sync' ||
        (req.method === 'GET' && !path.startsWith('/api/') && !path.startsWith('/auth/'));
      if (routine && !failed) return;
      const ms = Number((process.hrtime.bigint() - started) / 1_000_000n);
      log(`${new Date().toISOString()} ${req.method} ${path} ${res.statusCode} ${ms}ms ip=${req.ip ?? '-'}`);
    });
    next();
  };
}
