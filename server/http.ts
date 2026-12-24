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
