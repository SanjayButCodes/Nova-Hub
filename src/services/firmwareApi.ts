import type { FirmwareInfo } from '../types/hub';
import { mapFirmwareError } from '../utils/firmware';
import { apiFetch, apiUrl, authHeaders, getSessionToken, noteUnauthorized } from './api';

export type FirmwareResult = { ok: true; info: FirmwareInfo } | { ok: false; error: string };

const EMPTY_INFO: FirmwareInfo = { available: false, version: null, size: 0, sha256: null, uploadedAt: null, notes: null };

function readInfo(data: unknown): FirmwareInfo {
  const raw = (data && typeof data === 'object' && 'firmware' in data ? (data as { firmware: unknown }).firmware : data) as
    | Partial<FirmwareInfo>
    | null;
  if (!raw || typeof raw !== 'object') return EMPTY_INFO;
  return {
    available: Boolean(raw.available),
    version: typeof raw.version === 'string' ? raw.version : null,
    size: typeof raw.size === 'number' ? raw.size : 0,
    sha256: typeof raw.sha256 === 'string' ? raw.sha256 : null,
    uploadedAt: typeof raw.uploadedAt === 'string' ? raw.uploadedAt : null,
    notes: typeof raw.notes === 'string' ? raw.notes : null,
  };
}

function serverMessage(data: unknown): string | null {
  return data && typeof data === 'object' && typeof (data as { error?: unknown }).error === 'string'
    ? (data as { error: string }).error
    : null;
}

async function request(method: 'GET' | 'DELETE'): Promise<FirmwareResult> {
  try {
    const res = await apiFetch('/api/firmware', { method });
    const data: unknown = await res.json().catch(() => null);
    if (!res.ok) return { ok: false, error: mapFirmwareError(res.status, serverMessage(data)) };
    return { ok: true, info: readInfo(data) };
  } catch {
    return { ok: false, error: mapFirmwareError(null) };
  }
}

export function fetchFirmwareInfo(): Promise<FirmwareResult> {
  return request('GET');
}

export function deleteFirmware(): Promise<FirmwareResult> {
  return request('DELETE');
}

export interface FirmwareUpload {
  promise: Promise<FirmwareResult>;
  abort: () => void;
}

/** Sends the raw .bin as the request body; XHR is used because fetch cannot report upload progress. */
export function uploadFirmware(
  file: File,
  options: { version?: string; notes?: string; onProgress?: (fraction: number) => void },
): FirmwareUpload {
  const xhr = new XMLHttpRequest();
  const query = new URLSearchParams();
  if (options.version?.trim()) query.set('version', options.version.trim());
  if (options.notes?.trim()) query.set('notes', options.notes.trim());
  const qs = query.toString();

  const promise = new Promise<FirmwareResult>((resolve) => {
    xhr.open('POST', apiUrl(`/api/firmware${qs ? `?${qs}` : ''}`));
    xhr.setRequestHeader('Content-Type', 'application/octet-stream');
    for (const [name, value] of Object.entries(authHeaders())) xhr.setRequestHeader(name, value);
    const sentToken = getSessionToken();
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable && e.total > 0) options.onProgress?.(e.loaded / e.total);
    };
    xhr.onload = () => {
      let data: unknown = null;
      try {
        data = JSON.parse(xhr.responseText);
      } catch {
        // Not JSON: the status below is enough.
      }
      if (xhr.status === 401) noteUnauthorized(sentToken, data);
      if (xhr.status >= 200 && xhr.status < 300) resolve({ ok: true, info: readInfo(data) });
      else resolve({ ok: false, error: mapFirmwareError(xhr.status, serverMessage(data)) });
    };
    xhr.onerror = () => resolve({ ok: false, error: mapFirmwareError(null) });
    xhr.onabort = () => resolve({ ok: false, error: 'Upload cancelled.' });
    xhr.send(file);
  });

  return { promise, abort: () => xhr.abort() };
}
