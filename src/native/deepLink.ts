export type AuthDeepLink =
  | { kind: 'code'; code: string; warning?: string }
  | { kind: 'error'; error: string };

/** Reads `novahub://auth?code=...[&warning=...]` or `novahub://auth?error=...`; anything else is not ours. */
export function parseAuthDeepLink(url: string): AuthDeepLink | null {
  const match = /^novahub:\/\/auth\/?(?:\?([^#]*))?(?:#.*)?$/i.exec(url.trim());
  if (!match) return null;
  const params = new URLSearchParams(match[1] ?? '');
  const error = params.get('error');
  if (error) return { kind: 'error', error: error.slice(0, 64) };
  const code = params.get('code');
  if (!code) return null;
  const warning = params.get('warning');
  return warning ? { kind: 'code', code, warning: warning.slice(0, 64) } : { kind: 'code', code };
}
