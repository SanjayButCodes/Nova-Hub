import type { Request, RequestHandler, Response } from 'express';

export interface HitResult {
  allowed: boolean;
  retryAfterSeconds: number;
}

const MAX_KEYS = 10_000;

/** Fixed-window counter kept in memory. A restart forgets everything, which is fine for a single small server. */
export class RateLimiter {
  private windows = new Map<string, { count: number; resetAt: number }>();

  constructor(
    readonly windowMs: number,
    readonly max: number,
    private readonly now: () => number = Date.now,
  ) {}

  /** Counts one request for `key`. */
  hit(key: string): HitResult {
    const now = this.now();
    let entry = this.windows.get(key);
    if (!entry || entry.resetAt <= now) {
      this.makeRoom(now);
      entry = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(key, entry);
    }
    entry.count += 1;
    return {
      allowed: entry.count <= this.max,
      retryAfterSeconds: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)),
    };
  }

  /** Drops finished windows, and the oldest ones when an attacker invents endless keys. */
  private makeRoom(now: number): void {
    if (this.windows.size < MAX_KEYS) return;
    for (const [key, entry] of this.windows) {
      if (entry.resetAt <= now) this.windows.delete(key);
    }
    if (this.windows.size < MAX_KEYS) return;
    let drop = Math.ceil(MAX_KEYS / 10);
    for (const key of this.windows.keys()) {
      this.windows.delete(key);
      if (--drop <= 0) break;
    }
  }
}

export interface RateLimitOptions {
  message?: string;
  /** Replaces the default JSON 429 answer (browser pages prefer a redirect). */
  onLimit?: (req: Request, res: Response, retryAfterSeconds: number) => void;
}

/** Express middleware that counts requests per client address (`req.ip`, so set TRUST_PROXY behind a proxy). */
export function rateLimit(limiter: RateLimiter, options: RateLimitOptions = {}): RequestHandler {
  return (req, res, next) => {
    const result = limiter.hit(req.ip ?? 'unknown');
    if (result.allowed) {
      next();
      return;
    }
    res.setHeader('Retry-After', String(result.retryAfterSeconds));
    if (options.onLimit) {
      options.onLimit(req, res, result.retryAfterSeconds);
      return;
    }
    res.status(429).json({
      error: options.message ?? 'Too many requests. Wait a moment and try again.',
      code: 'rate_limited',
    });
  };
}
