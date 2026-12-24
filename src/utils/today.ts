/** Minutes from `now` until the next time the clock shows "HH:MM" (today, or tomorrow when it has passed). */
export function minutesUntilTime(time: string, now: Date): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  if (!m) return null;
  const target = Number(m[1]) * 60 + Number(m[2]);
  const current = now.getHours() * 60 + now.getMinutes();
  const diff = target - current;
  return diff >= 0 ? diff : diff + 24 * 60;
}

/** "now", "in 25 min", "in 2 h 10 min". */
export function describeCountdown(minutes: number): string {
  const total = Math.max(0, Math.round(minutes));
  if (total === 0) return 'now';
  if (total < 60) return `in ${total} min`;
  const h = Math.floor(total / 60);
  const rest = total % 60;
  return rest === 0 ? `in ${h} h` : `in ${h} h ${rest} min`;
}

/** Wait this long between two briefing refreshes so the server and the AI quota are not hammered. */
export const BRIEFING_REFRESH_COOLDOWN_MS = 20_000;

/** Whole seconds left before a refresh button may be used again; 0 when it may be used now. */
export function cooldownSecondsLeft(lastAtMs: number | null, nowMs: number, cooldownMs: number): number {
  if (lastAtMs === null) return 0;
  const left = lastAtMs + cooldownMs - nowMs;
  return left > 0 ? Math.ceil(left / 1000) : 0;
}

/** Puts an item back where it was (clamped), for Undo after a delete. */
export function restoreAtIndex<T>(list: readonly T[], item: T, index: number): T[] {
  const at = Math.max(0, Math.min(index, list.length));
  return [...list.slice(0, at), item, ...list.slice(at)];
}

/** Puts a deleted alarm back and keeps the list sorted by time, like adding one does. */
export function restoreSortedByTime<T extends { time: string }>(list: readonly T[], item: T): T[] {
  return [...list, item].sort((a, b) => a.time.localeCompare(b.time));
}

/** The tab a horizontal swipe leads to, or null when the gesture is too short, too diagonal or at the end. */
export function swipeTargetTab<T extends string>(
  current: T,
  dx: number,
  dy: number,
  order: readonly T[],
  minDistance = 80,
): T | null {
  if (Math.abs(dx) < minDistance || Math.abs(dy) > Math.abs(dx) * 0.5) return null;
  const index = order.indexOf(current);
  if (index < 0) return null;
  return order[dx < 0 ? index + 1 : index - 1] ?? null;
}

const AUTH_ERROR_MESSAGES: Record<string, string> = {
  not_configured:
    'Google sign-in is not set up on this server yet. Add the Google keys to .env (README, step 2) or turn on DEMO_MODE.',
  denied: 'Google sign-in was cancelled.',
  state: 'That sign-in link expired or was opened twice. Please try again.',
  not_allowed: 'This Google account is not allowed to use this Nova Hub.',
  missing_scopes: 'Nova Hub needs Calendar and Tasks access. Sign in again and tick every box.',
  no_refresh_token:
    'Google would not let Nova Hub stay connected. Remove Nova Hub at myaccount.google.com/permissions, then sign in again.',
  rate_limited: 'Too many sign-in attempts in a short time. Wait a minute, then tap the button again.',
  failed: 'Google sign-in failed. Please try again.',
};

/** Friendly text for the ?auth_error=... code the server leaves after a failed sign-in. */
export function authErrorMessage(code: string): string {
  return AUTH_ERROR_MESSAGES[code] ?? AUTH_ERROR_MESSAGES.failed;
}

/** What a briefing came back with: the AI text, or the server's plain fallback when Gemini is down. */
export interface BriefingFallbackText {
  summaryLine: string;
  voiceScript: string;
}

export function readBriefingFallback(body: unknown): BriefingFallbackText | null {
  if (!body || typeof body !== 'object') return null;
  const raw = (body as { fallback?: unknown }).fallback;
  if (!raw || typeof raw !== 'object') return null;
  const { summaryLine, voiceScript } = raw as Record<string, unknown>;
  if (typeof summaryLine !== 'string' || !summaryLine.trim()) return null;
  return {
    summaryLine: summaryLine.trim().slice(0, 300),
    voiceScript: typeof voiceScript === 'string' ? voiceScript.trim().slice(0, 600) : '',
  };
}
