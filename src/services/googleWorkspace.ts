import type { CalendarEvent, GoogleTaskItem, GoogleTaskList } from '../types/hub';
import type { RawGoogleTask, RawGoogleTaskList, RawGoogleCalendarEvent } from '../types/google';
import { mapGoogleCalendarEvents } from '../utils/calendarMapping';
import { apiFetch } from './api';

/** Google needs to be (re)connected on the server. */
export class WorkspaceAuthError extends Error {
  status: number;
  constructor(message: string, status = 401) {
    super(message);
    this.name = 'WorkspaceAuthError';
    this.status = status;
  }
}

// The server keeps the Google login, so the browser only talks to our own /api.
async function workspaceFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await apiFetch(url, {
    ...init,
    headers: { 'Content-Type': 'application/json', ...(init?.headers ?? {}) },
  });

  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as { error?: string } | null;
    if (res.status === 401 || res.status === 403) {
      throw new WorkspaceAuthError(
        data?.error || 'Google is not connected. Please reconnect Google.',
        res.status,
      );
    }
    throw new Error(data?.error || `Request failed (${res.status}).`);
  }

  return (await res.json()) as T;
}

function toTaskItem(raw: RawGoogleTask, taskListId: string, fallbackTitle: string): GoogleTaskItem {
  return {
    id: raw.id,
    title: raw.title?.trim() || fallbackTitle,
    notes: raw.notes?.trim() || undefined,
    status: raw.status === 'completed' ? 'completed' : 'needsAction',
    due: raw.due,
    updated: raw.updated,
    taskListId,
  };
}

export async function fetchCalendarEventsForRange(start: Date, end: Date): Promise<CalendarEvent[]> {
  const params = new URLSearchParams({
    timeMin: start.toISOString(),
    timeMax: end.toISOString(),
  });
  const data = await workspaceFetch<{ items?: RawGoogleCalendarEvent[] }>(
    `/api/google/calendar/events?${params.toString()}`,
  );
  return mapGoogleCalendarEvents(data.items ?? []);
}

export async function fetchTodayCalendarEvents(now: Date = new Date()): Promise<CalendarEvent[]> {
  const startOfDay = new Date(now);
  startOfDay.setHours(0, 0, 0, 0);

  const endOfDay = new Date(now);
  endOfDay.setHours(23, 59, 59, 999);

  return fetchCalendarEventsForRange(startOfDay, endOfDay);
}

export async function fetchTaskLists(): Promise<GoogleTaskList[]> {
  const data = await workspaceFetch<{ items?: RawGoogleTaskList[] }>('/api/google/tasks/lists');
  return (data.items ?? []).map((list) => ({
    id: list.id,
    title: list.title?.trim() || 'My Tasks',
  }));
}

export async function fetchTasksForList(taskListId: string): Promise<GoogleTaskItem[]> {
  const data = await workspaceFetch<{ items?: RawGoogleTask[] }>(
    `/api/google/tasks/lists/${encodeURIComponent(taskListId)}/tasks`,
  );
  return (data.items ?? [])
    .filter((item) => Boolean(item.title?.trim()))
    .map((item) => toTaskItem(item, taskListId, 'Task'));
}

export async function createGoogleTask(
  taskListId: string,
  title: string,
  notes?: string,
): Promise<GoogleTaskItem> {
  const created = await workspaceFetch<RawGoogleTask>(
    `/api/google/tasks/lists/${encodeURIComponent(taskListId)}/tasks`,
    {
      method: 'POST',
      body: JSON.stringify({ title: title.trim(), ...(notes?.trim() ? { notes: notes.trim() } : {}) }),
    },
  );
  return toTaskItem(created, taskListId, title.trim());
}

export async function updateGoogleTaskStatus(
  taskListId: string,
  taskId: string,
  status: 'needsAction' | 'completed',
): Promise<GoogleTaskItem> {
  const updated = await workspaceFetch<RawGoogleTask>(
    `/api/google/tasks/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'PATCH', body: JSON.stringify({ status }) },
  );
  return toTaskItem(updated, taskListId, 'Task');
}

export async function deleteGoogleTask(taskListId: string, taskId: string): Promise<void> {
  await workspaceFetch<{ ok: boolean }>(
    `/api/google/tasks/lists/${encodeURIComponent(taskListId)}/tasks/${encodeURIComponent(taskId)}`,
    { method: 'DELETE' },
  );
}
