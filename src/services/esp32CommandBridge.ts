import type {
  DeviceInfo,
  Esp32BackendCommand,
  Esp32CommandType,
  NovaDeviceStatus,
} from '../types/hub';
import { apiFetch } from './api';

export function buildBackendCommand(
  command: Esp32CommandType,
  payload: Record<string, unknown>,
  nowIso: string = new Date().toISOString(),
): Esp32BackendCommand {
  return {
    id: `cmd-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    timestamp: nowIso,
    command,
    payload,
  };
}

/**
 * Masks sensitive Wi-Fi / Hotspot passwords before storing or inspecting command objects in browser state.
 */
export function sanitizeCommandPayloadForDisplay(
  command: Esp32CommandType,
  payload: Record<string, unknown>,
): Record<string, unknown> {
  if (command === 'WIFI_CONNECT' || command === 'HOTSPOT_MODE') {
    return {
      ...payload,
      password:
        typeof payload.password === 'string' && payload.password.length > 0
          ? '••••••••'
          : '',
    };
  }
  if (command === 'WIFI_PROFILES_SYNC' && Array.isArray(payload.networks)) {
    return {
      ...payload,
      networks: payload.networks.map((entry) => {
        const net = (entry || {}) as Record<string, unknown>;
        return {
          ...net,
          password:
            typeof net.password === 'string' && net.password.length > 0
              ? '••••••••'
              : '',
        };
      }),
    };
  }
  return payload;
}

export interface DispatchResult {
  envelope: Esp32BackendCommand;
  ok: boolean;
  /** Why the command did not reach the server (only when ok is false). */
  error?: string;
}

async function readServerError(res: Response): Promise<string> {
  try {
    const data = (await res.json()) as { error?: unknown };
    if (typeof data.error === 'string' && data.error) return data.error;
  } catch {
    // Not JSON: fall back to the status below.
  }
  return res.status === 401 ? 'signed out' : `HTTP ${res.status}`;
}

export async function dispatchEsp32Command(
  command: Esp32CommandType,
  payload: Record<string, unknown>,
): Promise<DispatchResult> {
  const envelope = buildBackendCommand(command, payload);
  const safeEnvelope: Esp32BackendCommand = {
    ...envelope,
    payload: sanitizeCommandPayloadForDisplay(command, payload),
  };

  if (typeof window !== 'undefined') {
    window.dispatchEvent(
      new CustomEvent('novahub:esp32-command', { detail: safeEnvelope }),
    );
  }

  try {
    const res = await apiFetch('/api/nova/commands', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(envelope),
    });
    if (!res.ok) {
      return { envelope: safeEnvelope, ok: false, error: await readServerError(res) };
    }
  } catch {
    return { envelope: safeEnvelope, ok: false, error: 'network error' };
  }

  return { envelope: safeEnvelope, ok: true };
}

export type NovaStatusFetch =
  | { ok: true; status: NovaDeviceStatus; stateRev: number }
  | { ok: false; reason: 'network' | 'signed-out' | 'server' };

export async function fetchNovaDeviceStatus(): Promise<NovaStatusFetch> {
  try {
    const res = await apiFetch('/api/nova/status');
    if (res.status === 401) return { ok: false, reason: 'signed-out' };
    if (!res.ok) return { ok: false, reason: 'server' };
    const data = (await res.json()) as { status?: NovaDeviceStatus; stateRev?: number };
    if (!data.status) return { ok: false, reason: 'server' };
    // A server from before OTA updates does not send the firmware fields.
    const status: NovaDeviceStatus = {
      ...data.status,
      firmwareVersion: data.status.firmwareVersion ?? null,
      firmwareUpdate: data.status.firmwareUpdate ?? { state: 'idle', targetVersion: null, error: null, at: null },
    };
    return { ok: true, status, stateRev: data.stateRev ?? 0 };
  } catch {
    return { ok: false, reason: 'network' };
  }
}

export async function fetchDeviceInfo(): Promise<DeviceInfo | null> {
  try {
    const res = await apiFetch('/api/device');
    return res.ok ? ((await res.json()) as DeviceInfo) : null;
  } catch {
    return null;
  }
}

/** Creates a new device token. The ESP32 must be given the new one afterwards. */
export async function rotateDeviceToken(): Promise<DeviceInfo | null> {
  try {
    const res = await apiFetch('/api/device/token', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    return res.ok ? ((await res.json()) as DeviceInfo) : null;
  } catch {
    return null;
  }
}
