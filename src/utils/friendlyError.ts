/** Shown when a request cannot reach our own server at all. */
export const SERVER_UNREACHABLE_MESSAGE =
  "Can't reach the Nova Hub server. Check that it is running and that this device is on the same network.";

export const BRIEFING_FALLBACK_MESSAGE =
  'The smart briefing is unavailable right now. Weather and schedule are still up to date.';

/** fetch() rejects with a TypeError when there is no connection; browsers word it differently. */
export function isNetworkError(err: unknown): boolean {
  if (err === 'network error') return true;
  if (!(err instanceof TypeError)) return false;
  return /failed to fetch|networkerror|load failed|network request failed|fetch failed/i.test(err.message);
}

// Messages such as "Request failed (500)." or a JSON parse error mean nothing to the user.
function isTechnical(message: string): boolean {
  return /^(request failed|http \d{3}|unexpected token|unexpected end|failed to execute|json)/i.test(message.trim()) || /[<>{}]/.test(message);
}

/** A message that can be shown to the user: connection problems and technical text are replaced. */
export function friendlyErrorMessage(err: unknown, fallback: string): string {
  if (isNetworkError(err)) return SERVER_UNREACHABLE_MESSAGE;
  if (err instanceof Error) {
    const message = err.message.trim();
    if (message && !isTechnical(message)) return message;
  }
  return fallback;
}

/** "just now", "5 min ago", "3 h ago", "2 d ago" for a number of seconds. */
export function describeAge(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds));
  if (s < 45) return 'just now';
  if (s < 3600) return `${Math.max(1, Math.round(s / 60))} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
}
