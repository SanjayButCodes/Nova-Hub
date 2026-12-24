import type { HubState } from '../types/hub';
import { apiFetch } from './api';

export async function fetchRemoteState(): Promise<{ state: HubState | null; rev: number } | null> {
  try {
    const res = await apiFetch('/api/state');
    if (!res.ok) return null;
    return (await res.json()) as { state: HubState | null; rev: number };
  } catch {
    return null;
  }
}

/** Saves the settings on the server. Returns the new revision, or null if it failed. */
export async function saveRemoteState(state: HubState): Promise<number | null> {
  try {
    const res = await apiFetch('/api/state', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ state }),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { rev?: number };
    return typeof data.rev === 'number' ? data.rev : null;
  } catch {
    return null;
  }
}
