import type { FirmwareUpdateStatus } from '../types/hub';

/** Same limits as the server: the Nova's OTA slot is about 1.9 MB, and a real app is never tiny. */
export const MAX_FIRMWARE_BYTES = 1_900_000;
export const MIN_FIRMWARE_BYTES = 100 * 1024;

export const MAX_VERSION_LENGTH = 16;
export const MAX_NOTES_LENGTH = 200;

/** "512 KB", "1.84 MB", or a dash when the size is unknown. */
export function formatBytes(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '-';
  if (bytes < 1024) return `${Math.round(bytes)} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Why a picked file cannot be used as a Nova image, or null when it looks fine. */
export function validateFirmwareFile(file: { name: string; size: number }): string | null {
  const name = file.name.toLowerCase();
  if (!name.endsWith('.bin')) return 'Choose the compiled .bin file, for example nova.ino.bin.';
  if (/bootloader|partitions/.test(name)) {
    return 'This is the bootloader or partition file. Use the one named like nova.ino.bin.';
  }
  if (file.size <= 0) return 'The file is empty.';
  if (file.size < MIN_FIRMWARE_BYTES) {
    return `The file is only ${formatBytes(file.size)}. A Nova app is at least ${formatBytes(MIN_FIRMWARE_BYTES)}, so this is probably the wrong file.`;
  }
  if (file.size > MAX_FIRMWARE_BYTES) {
    return `The file is ${formatBytes(file.size)}. The Nova can store at most ${formatBytes(MAX_FIRMWARE_BYTES)}.`;
  }
  return null;
}

/** Keeps the version label printable and short enough for the Nova screen. */
export function cleanVersionInput(raw: string): string {
  return raw.replace(/[^0-9A-Za-z._-]/g, '').slice(0, MAX_VERSION_LENGTH);
}

function versionParts(version: string): Array<number | string> {
  return version
    .trim()
    .replace(/^v/i, '')
    .split(/[.\-+_]/)
    .filter((part) => part !== '')
    .map((part) => (/^\d+$/.test(part) ? Number(part) : part.toLowerCase()));
}

/** Negative when a is older than b, 0 when equal, positive when newer. Numbers sort before words. */
export function compareVersions(a: string, b: string): number {
  const pa = versionParts(a);
  const pb = versionParts(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const x = pa[i] ?? 0;
    const y = pb[i] ?? 0;
    if (x === y) continue;
    if (typeof x === 'number' && typeof y === 'number') return x < y ? -1 : 1;
    if (typeof x === 'number') return 1;
    if (typeof y === 'number') return -1;
    return x < y ? -1 : 1;
  }
  return 0;
}

export type VersionRelation = 'unknown' | 'update' | 'same' | 'older';

/** How the image on the server compares with what the Nova is running. */
export function relateVersions(running: string | null, stored: string | null): VersionRelation {
  if (!running || !stored) return 'unknown';
  const diff = compareVersions(stored, running);
  if (diff === 0) return 'same';
  return diff > 0 ? 'update' : 'older';
}

/** Plain-language text for an upload or delete failure from the server. */
export function mapFirmwareError(status: number | null, serverMessage?: string | null): string {
  const text = (serverMessage ?? '').toLowerCase();
  if (status === null) return 'Nova Hub cannot be reached. Check your connection and try again.';
  if (status === 401) return 'You are signed out. Sign in again and retry.';
  if (status === 413 || /too large|too big|size/.test(text)) {
    return `The file is too big for the Nova (limit ${formatBytes(MAX_FIRMWARE_BYTES)}).`;
  }
  if (status === 415 || /not a firmware|magic|invalid image|header/.test(text)) {
    return 'This does not look like a Nova firmware image. Use the file named like nova.ino.bin.';
  }
  if (status === 429) return 'Too many tries. Wait a minute and try again.';
  if (status === 404) return 'No firmware image is stored on the server.';
  if (status >= 500) return 'The server could not save the file. Try again.';
  if (serverMessage) return serverMessage;
  return `The server refused the request (HTTP ${status}).`;
}

/** Plain-language text for the error the Nova reports when an update fails. */
export function describeUpdateError(error: string | null | undefined): string {
  const text = (error ?? '').toLowerCase();
  if (!text) return 'The update did not finish. Your Nova keeps running its current version.';
  if (/no answer/.test(text)) {
    return 'The Nova stopped answering during the update. Check that it is powered and online, then try again.';
  }
  if (/old version/.test(text)) {
    return 'The Nova restarted on its old version. The image may have been rejected; upload it again and retry.';
  }
  if (/sha|checksum|hash|md5/.test(text)) {
    return 'The download was damaged (checksum mismatch). Upload the file again and retry.';
  }
  if (/space|too big|too large|size/.test(text)) return 'The image does not fit on the Nova.';
  if (/wifi|connect|network|dns|resolve|timeout/.test(text)) {
    return 'The Nova lost its connection while downloading. Check its Wi-Fi and retry.';
  }
  if (/http|download|read/.test(text)) return 'The Nova could not download the image from this server.';
  if (/flash|write|begin|end|ota|partition/.test(text)) {
    return 'The Nova could not write the image. It keeps running its current version.';
  }
  return `The update failed (${error}). Your Nova keeps running its current version.`;
}

export function isUpdateBusy(update: Pick<FirmwareUpdateStatus, 'state'> | null | undefined): boolean {
  return update?.state === 'queued' || update?.state === 'running';
}

export type StepState = 'todo' | 'active' | 'done' | 'failed';

export interface UpdateStep {
  id: 'queued' | 'running' | 'restarted';
  label: string;
  state: StepState;
}

/** The three stages shown while an update is on its way. */
export function describeUpdateSteps(update: Pick<FirmwareUpdateStatus, 'state'> | null | undefined): UpdateStep[] {
  const state = update?.state ?? 'idle';
  const labels = {
    queued: 'Waiting for the Nova to check in',
    running: 'Downloading and installing',
    restarted: 'Restarted on the new version',
  } as const;
  const make = (queued: StepState, running: StepState, restarted: StepState): UpdateStep[] => [
    { id: 'queued', label: labels.queued, state: queued },
    { id: 'running', label: labels.running, state: running },
    { id: 'restarted', label: labels.restarted, state: restarted },
  ];
  switch (state) {
    case 'queued':
      return make('active', 'todo', 'todo');
    case 'running':
      return make('done', 'active', 'todo');
    case 'ok':
      return make('done', 'done', 'done');
    case 'failed':
      return make('done', 'failed', 'todo');
    default:
      return make('todo', 'todo', 'todo');
  }
}

/** Whole minutes since an ISO time, or null when it cannot be read. */
export function minutesSince(iso: string | null | undefined, nowMs: number): number | null {
  if (!iso) return null;
  const t = new Date(iso).getTime();
  return Number.isFinite(t) ? Math.max(0, Math.floor((nowMs - t) / 60_000)) : null;
}
