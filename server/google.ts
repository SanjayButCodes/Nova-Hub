import type {
  RawGoogleCalendarEvent,
  RawGoogleTask,
  RawGoogleTaskList,
} from '../src/types/google';
import { GOOGLE_SCOPES, type Config } from './config';
import type { Store, UserRecord } from './store';

export type WorkspaceErrorCode = 'not_linked' | 'google_auth' | 'google_api';

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code: WorkspaceErrorCode = 'google_api',
  ) {
    super(message);
    this.name = 'WorkspaceError';
  }
}

/** What the rest of the server needs from Google Calendar and Google Tasks. */
export interface Workspace {
  isLinked(user: UserRecord): boolean;
  /** Drop cached tokens after a new sign-in. */
  forget(userId: string): void;
  listEvents(user: UserRecord, timeMin: string, timeMax: string): Promise<RawGoogleCalendarEvent[]>;
  listTaskLists(user: UserRecord): Promise<RawGoogleTaskList[]>;
  listTasks(user: UserRecord, listId: string): Promise<RawGoogleTask[]>;
  createTask(
    user: UserRecord,
    listId: string,
    input: { title: string; notes?: string },
  ): Promise<RawGoogleTask>;
  setTaskStatus(
    user: UserRecord,
    listId: string,
    taskId: string,
    status: 'needsAction' | 'completed',
  ): Promise<RawGoogleTask>;
  deleteTask(user: UserRecord, listId: string, taskId: string): Promise<void>;
}

const CALENDAR_SCOPE = 'https://www.googleapis.com/auth/calendar.events.readonly';
const TASKS_SCOPE = 'https://www.googleapis.com/auth/tasks';

type FetchFn = typeof fetch;

const REQUEST_TIMEOUT_MS = 5000;

// A hung Google request surfaces as the same WorkspaceError a failed one does.
async function timedFetch(
  fetchFn: FetchFn,
  url: string,
  init: RequestInit,
  failure: () => WorkspaceError,
): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS) });
  } catch {
    throw failure();
  }
}

export function redirectUri(cfg: Config): string {
  return `${cfg.appUrl}/auth/google/callback`;
}

export function buildAuthUrl(cfg: Config, state: string, forceConsent: boolean): string {
  const params = new URLSearchParams({
    client_id: cfg.googleClientId,
    redirect_uri: redirectUri(cfg),
    response_type: 'code',
    scope: GOOGLE_SCOPES.join(' '),
    // "offline" + "consent" makes Google hand out a refresh token the server keeps.
    access_type: 'offline',
    prompt: forceConsent ? 'consent select_account' : 'select_account',
    state,
  });
  return `${cfg.google.authUrl}?${params.toString()}`;
}

export interface TokenResult {
  accessToken: string;
  refreshToken: string | null;
  expiresIn: number;
  scopes: string[];
}

export async function exchangeCode(
  cfg: Config,
  code: string,
  fetchFn: FetchFn = fetch,
): Promise<TokenResult> {
  const res = await timedFetch(
    fetchFn,
    cfg.google.tokenUrl,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: cfg.googleClientId,
        client_secret: cfg.googleClientSecret,
        redirect_uri: redirectUri(cfg),
        grant_type: 'authorization_code',
      }),
    },
    () => new WorkspaceError('Google did not answer the sign-in request.', 502, 'google_auth'),
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.access_token !== 'string') {
    throw new WorkspaceError('Google did not accept the sign-in code.', 502, 'google_auth');
  }
  return {
    accessToken: data.access_token,
    refreshToken: typeof data.refresh_token === 'string' ? data.refresh_token : null,
    expiresIn: Number(data.expires_in) || 3600,
    scopes: typeof data.scope === 'string' ? data.scope.split(' ') : [],
  };
}

export interface GoogleProfile {
  id: string;
  email: string;
  name: string;
  emailVerified: boolean;
}

export async function fetchUserInfo(
  cfg: Config,
  accessToken: string,
  fetchFn: FetchFn = fetch,
): Promise<GoogleProfile> {
  const res = await timedFetch(
    fetchFn,
    cfg.google.userInfoUrl,
    { headers: { Authorization: `Bearer ${accessToken}` } },
    () => new WorkspaceError('Google did not answer the profile request.', 502, 'google_auth'),
  );
  const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;
  if (!res.ok || typeof data.sub !== 'string' || typeof data.email !== 'string') {
    throw new WorkspaceError('Could not read your Google profile.', 502, 'google_auth');
  }
  return {
    id: data.sub,
    email: data.email.toLowerCase(),
    name: typeof data.name === 'string' && data.name ? data.name : data.email,
    emailVerified: data.email_verified === true,
  };
}

export function hasWorkspaceScopes(scopes: string[]): boolean {
  return scopes.includes(CALENDAR_SCOPE) && scopes.includes(TASKS_SCOPE);
}

function mapGoogleError(status: number, body: unknown): WorkspaceError {
  const error = (body as { error?: { message?: string; status?: string; errors?: Array<{ reason?: string }> } })
    ?.error;
  const message = error?.message || `Google API error (${status}).`;
  const reason = `${error?.errors?.[0]?.reason ?? ''} ${error?.status ?? ''}`;

  if (status === 401) {
    return new WorkspaceError('Google rejected the saved sign-in. Reconnect Google.', 401, 'google_auth');
  }
  if (status === 403 && /insufficient|PERMISSION_DENIED/i.test(reason)) {
    return new WorkspaceError(
      'Google did not allow Calendar/Tasks access. Reconnect Google and tick every box.',
      403,
      'google_auth',
    );
  }
  if (status === 404) return new WorkspaceError(message, 404);
  // e.g. "Google Calendar API has not been used in project ... before or it is disabled."
  return new WorkspaceError(message, 502);
}

export class GoogleWorkspace implements Workspace {
  private tokens = new Map<string, { token: string; expiresAt: number }>();
  private refreshing = new Map<string, Promise<string>>();

  constructor(
    private readonly cfg: Config,
    private readonly store: Store,
    private readonly fetchFn: FetchFn = fetch,
  ) {}

  isLinked(user: UserRecord): boolean {
    return Boolean(user.googleRefreshToken) && hasWorkspaceScopes(user.googleScopes);
  }

  /** Forget the cached access token (used after a new sign-in). */
  forget(userId: string): void {
    this.tokens.delete(userId);
  }

  private accessToken(user: UserRecord, forceRefresh: boolean): Promise<string> {
    const cached = this.tokens.get(user.id);
    if (!forceRefresh && cached && cached.expiresAt - 60_000 > Date.now()) {
      return Promise.resolve(cached.token);
    }
    const pending = this.refreshing.get(user.id);
    if (pending) return pending;

    const request = this.refreshAccessToken(user).finally(() => this.refreshing.delete(user.id));
    this.refreshing.set(user.id, request);
    return request;
  }

  private async refreshAccessToken(user: UserRecord): Promise<string> {
    if (!user.googleRefreshToken) {
      throw new WorkspaceError('Google is not connected yet.', 401, 'not_linked');
    }
    const res = await timedFetch(
      this.fetchFn,
      this.cfg.google.tokenUrl,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
          client_id: this.cfg.googleClientId,
          client_secret: this.cfg.googleClientSecret,
          refresh_token: user.googleRefreshToken,
          grant_type: 'refresh_token',
        }),
      },
      () => new WorkspaceError('Could not refresh the Google sign-in.', 502),
    );
    const data = (await res.json().catch(() => ({}))) as Record<string, unknown>;

    if (!res.ok || typeof data.access_token !== 'string') {
      if (data.error === 'invalid_grant') {
        // Revoked, or expired (Google test-mode apps expire after 7 days).
        this.store.update(user.id, (u) => {
          u.googleRefreshToken = null;
        });
        this.tokens.delete(user.id);
        throw new WorkspaceError(
          'Google access expired or was revoked. Reconnect Google.',
          401,
          'google_auth',
        );
      }
      throw new WorkspaceError('Could not refresh the Google sign-in.', 502);
    }

    this.tokens.set(user.id, {
      token: data.access_token,
      expiresAt: Date.now() + (Number(data.expires_in) || 3600) * 1000,
    });
    return data.access_token;
  }

  private async call<T>(user: UserRecord, url: string, init: RequestInit = {}): Promise<T> {
    if (!this.isLinked(user)) {
      throw new WorkspaceError('Google is not connected yet.', 401, 'not_linked');
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const token = await this.accessToken(user, attempt > 0);
      const unreachable = () => new WorkspaceError('Google did not answer in time.', 502);
      const res = await timedFetch(
        this.fetchFn,
        url,
        {
          ...init,
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
            ...init.headers,
          },
        },
        unreachable,
      );

      if (res.status === 401 && attempt === 0) continue;
      if (res.status === 204) return undefined as T;

      const text = await res.text().catch(() => {
        throw unreachable();
      });
      let body: unknown;
      try {
        body = text ? JSON.parse(text) : undefined;
      } catch {
        body = undefined;
      }
      if (res.ok) return body as T;
      throw mapGoogleError(res.status, body);
    }
    throw new WorkspaceError('Google rejected the saved sign-in. Reconnect Google.', 401, 'google_auth');
  }

  async listEvents(user: UserRecord, timeMin: string, timeMax: string) {
    const params = new URLSearchParams({
      timeMin,
      timeMax,
      singleEvents: 'true',
      orderBy: 'startTime',
      maxResults: '100',
    });
    const data = await this.call<{ items?: RawGoogleCalendarEvent[] }>(
      user,
      `${this.cfg.google.calendarApi}/calendars/primary/events?${params.toString()}`,
    );
    return data.items ?? [];
  }

  async listTaskLists(user: UserRecord) {
    const data = await this.call<{ items?: RawGoogleTaskList[] }>(
      user,
      `${this.cfg.google.tasksApi}/users/@me/lists?maxResults=20`,
    );
    return data.items ?? [];
  }

  async listTasks(user: UserRecord, listId: string) {
    const params = new URLSearchParams({
      showCompleted: 'true',
      showHidden: 'false',
      maxResults: '50',
    });
    const data = await this.call<{ items?: RawGoogleTask[] }>(
      user,
      `${this.cfg.google.tasksApi}/lists/${encodeURIComponent(listId)}/tasks?${params.toString()}`,
    );
    return data.items ?? [];
  }

  createTask(user: UserRecord, listId: string, input: { title: string; notes?: string }) {
    return this.call<RawGoogleTask>(
      user,
      `${this.cfg.google.tasksApi}/lists/${encodeURIComponent(listId)}/tasks`,
      {
        method: 'POST',
        body: JSON.stringify({
          title: input.title,
          ...(input.notes ? { notes: input.notes } : {}),
        }),
      },
    );
  }

  setTaskStatus(
    user: UserRecord,
    listId: string,
    taskId: string,
    status: 'needsAction' | 'completed',
  ) {
    return this.call<RawGoogleTask>(
      user,
      `${this.cfg.google.tasksApi}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
      {
        method: 'PATCH',
        body: JSON.stringify({
          status,
          completed: status === 'completed' ? new Date().toISOString() : null,
        }),
      },
    );
  }

  async deleteTask(user: UserRecord, listId: string, taskId: string) {
    await this.call<void>(
      user,
      `${this.cfg.google.tasksApi}/lists/${encodeURIComponent(listId)}/tasks/${encodeURIComponent(taskId)}`,
      { method: 'DELETE' },
    );
  }
}
