import { useCallback, useEffect, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { AlertTriangle, Check, FileUp, HardDriveUpload, Loader, Trash2, X } from 'lucide-react';
import { StatusDot } from '../StatusDot';
import { deleteFirmware, fetchFirmwareInfo, uploadFirmware, type FirmwareUpload } from '../../services/firmwareApi';
import type { FirmwareInfo, NovaDeviceStatus } from '../../types/hub';
import { describeAge } from '../../utils/friendlyError';
import {
  cleanVersionInput,
  describeUpdateError,
  describeUpdateSteps,
  formatBytes,
  isUpdateBusy,
  mapFirmwareError,
  MAX_NOTES_LENGTH,
  MAX_VERSION_LENGTH,
  minutesSince,
  relateVersions,
  validateFirmwareFile,
} from '../../utils/firmware';
import { DANGER_BUTTON, DARK_BUTTON, Panel, PRIMARY_BUTTON, SMALL_BUTTON, TEXT_INPUT } from './primitives';

interface FirmwareSectionProps {
  novaStatus: NovaDeviceStatus;
  /** Sends the FIRMWARE_UPDATE command; resolves null when the server accepted it, else the reason. */
  onRequestUpdate: (targetVersion: string | null, force: boolean) => Promise<string | null>;
}

function formatUploadedAt(iso: string | null): string {
  if (!iso) return '-';
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? '-'
    : d.toLocaleString(undefined, { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="shrink-0 text-xs text-slate-600">{label}</dt>
      <dd className="min-w-0 break-words text-right text-xs font-medium text-slate-900">{children}</dd>
    </div>
  );
}

export function FirmwareSection({ novaStatus, onRequestUpdate }: FirmwareSectionProps) {
  const [info, setInfo] = useState<FirmwareInfo | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);
  const [version, setVersion] = useState('');
  const [notes, setNotes] = useState('');
  const [progress, setProgress] = useState<number | null>(null);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const [uploadedNote, setUploadedNote] = useState<string | null>(null);
  const [dragOver, setDragOver] = useState(false);
  const [confirmUpdate, setConfirmUpdate] = useState(false);
  const [sending, setSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [clockMs, setClockMs] = useState(() => Date.now());
  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadRef = useRef<FirmwareUpload | null>(null);
  const mountedRef = useRef(true);

  const update = novaStatus.firmwareUpdate;
  const busy = isUpdateBusy(update);
  const uploading = progress !== null;
  const running = novaStatus.firmwareVersion;

  const load = useCallback(async () => {
    const result = await fetchFirmwareInfo();
    if (!mountedRef.current) return;
    if (result.ok) {
      setInfo(result.info);
      setLoadError(null);
    } else {
      setLoadError(result.error);
    }
  }, []);

  useEffect(() => {
    mountedRef.current = true;
    void load();
    return () => {
      mountedRef.current = false;
    };
  }, [load]);

  useEffect(() => {
    if (!busy) return;
    const timer = window.setInterval(() => setClockMs(Date.now()), 15_000);
    return () => window.clearInterval(timer);
  }, [busy]);

  const pickFile = (picked: File | undefined) => {
    if (!picked) return;
    setUploadedNote(null);
    setUploadError(null);
    const problem = validateFirmwareFile(picked);
    setFileError(problem);
    setFile(problem ? null : picked);
  };

  const onDrop = (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    setDragOver(false);
    if (!uploading) pickFile(e.dataTransfer.files[0]);
  };

  const startUpload = async () => {
    if (!file || uploading) return;
    setUploadError(null);
    setUploadedNote(null);
    setProgress(0);
    const task = uploadFirmware(file, { version, notes, onProgress: (f) => mountedRef.current && setProgress(f) });
    uploadRef.current = task;
    const result = await task.promise;
    uploadRef.current = null;
    if (!mountedRef.current) return;
    setProgress(null);
    if (result.ok) {
      setInfo(result.info);
      setUploadedNote(
        `Stored ${result.info.version ? `version ${result.info.version}` : 'the image'} (${formatBytes(result.info.size)}) on the server.`,
      );
      setFile(null);
      setVersion('');
      setNotes('');
      if (fileInputRef.current) fileInputRef.current.value = '';
    } else {
      setUploadError(result.error);
    }
  };

  const sendUpdate = async () => {
    setSending(true);
    setSendError(null);
    const failure = await onRequestUpdate(info?.version ?? null, relation === 'same');
    if (!mountedRef.current) return;
    setSending(false);
    setConfirmUpdate(false);
    if (failure !== null) setSendError(failure === 'network error' ? mapFirmwareError(null) : failure);
  };

  const removeImage = async () => {
    setDeleting(true);
    setDeleteError(null);
    const result = await deleteFirmware();
    if (!mountedRef.current) return;
    setDeleting(false);
    setConfirmDelete(false);
    if (result.ok) {
      setInfo(result.info);
      setUploadedNote(null);
    } else {
      setDeleteError(result.error);
    }
  };

  const relation = relateVersions(running, info?.available ? info.version : null);
  const canUpdate = Boolean(info?.available) && novaStatus.isOnline && !busy && !uploading && !sending;
  const blocker = !info?.available
    ? 'Upload an image first.'
    : !novaStatus.isOnline
      ? 'The Nova is offline. It must be online to receive the update.'
      : busy
        ? 'An update is already in progress.'
        : null;

  const steps = describeUpdateSteps(update);
  const showProgress = update.state !== 'idle';
  const queuedMinutes = update.state === 'queued' ? minutesSince(update.at, clockMs) : null;
  const lastSeen = novaStatus.lastSeenAt ? describeAge((Date.now() - new Date(novaStatus.lastSeenAt).getTime()) / 1000) : null;

  return (
    <div className="flex flex-col gap-3">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Panel>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">On your Nova</h4>
          <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900">{running ?? 'Unknown'}</p>
          <dl className="mt-2 flex flex-col gap-1">
            <Fact label="Status">
              <span className="inline-flex items-center gap-1.5">
                <StatusDot online={novaStatus.isOnline} />
                {novaStatus.isOnline ? 'Online' : 'Offline'}
              </span>
            </Fact>
            <Fact label="Last seen">{lastSeen ?? 'Never'}</Fact>
          </dl>
          {!running && (
            <p className="mt-2 text-xs text-slate-600">
              The version appears after the Nova checks in with firmware that reports it.
            </p>
          )}
        </Panel>

        <Panel>
          <h4 className="text-xs font-semibold uppercase tracking-wide text-slate-600">Stored on the server</h4>
          {info === null ? (
            <p className="mt-2 text-xs text-slate-600" role={loadError ? 'alert' : undefined}>
              {loadError ?? 'Loading...'}
            </p>
          ) : info.available ? (
            <>
              <p className="mt-1.5 font-mono text-xl font-semibold text-slate-900">{info.version ?? 'No version'}</p>
              <dl className="mt-2 flex flex-col gap-1">
                <Fact label="Size">{formatBytes(info.size)}</Fact>
                <Fact label="Uploaded">{formatUploadedAt(info.uploadedAt)}</Fact>
                {info.sha256 && (
                  <Fact label="SHA-256">
                    <span className="font-mono">{info.sha256.slice(0, 12)}</span>
                  </Fact>
                )}
                {info.notes && <Fact label="Notes">{info.notes}</Fact>}
              </dl>
              {relation !== 'unknown' && (
                <p
                  className={`mt-2 inline-block rounded-full px-2.5 py-1 text-[11px] font-semibold ${
                    relation === 'update'
                      ? 'bg-blue-100 text-blue-900'
                      : relation === 'same'
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-amber-100 text-amber-900'
                  }`}
                >
                  {relation === 'update'
                    ? 'Newer than your Nova'
                    : relation === 'same'
                      ? 'Same as your Nova'
                      : 'Older than your Nova'}
                </p>
              )}
            </>
          ) : (
            <p className="mt-2 text-xs text-slate-600">No image yet. Upload a .bin file below.</p>
          )}
        </Panel>
      </div>

      <Panel className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm font-medium text-slate-900">Update your Nova</p>
            <p className="mt-0.5 text-xs text-slate-600">
              {blocker ?? (relation === 'same' ? 'The Nova already runs this version. You can install it again.' : 'The Nova downloads the stored image over Wi-Fi.')}
            </p>
          </div>
          <button type="button" onClick={() => setConfirmUpdate(true)} disabled={!canUpdate} className={DARK_BUTTON}>
            <HardDriveUpload className="h-3.5 w-3.5" aria-hidden="true" />
            {relation === 'same' ? 'Reinstall' : 'Update Nova'}
          </button>
        </div>
        {sendError && (
          <p role="alert" className="text-xs font-medium text-red-800">
            {sendError}
          </p>
        )}

        {showProgress && (
          <div aria-live="polite" className="flex flex-col gap-3 ns-pop rounded-xl border border-slate-200 bg-slate-50 p-3.5">
            <ol className="flex flex-col gap-2">
              {steps.map((step) => (
                <li
                  key={step.id}
                  aria-current={step.state === 'active' ? 'step' : undefined}
                  className="flex items-center gap-2.5 text-xs"
                >
                  <span
                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                      step.state === 'done'
                        ? 'bg-emerald-100 text-emerald-800'
                        : step.state === 'active'
                          ? 'bg-blue-100 text-blue-800'
                          : step.state === 'failed'
                            ? 'bg-red-100 text-red-800'
                            : 'bg-slate-200 text-slate-600'
                    }`}
                  >
                    {step.state === 'done' ? (
                      <Check className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : step.state === 'active' ? (
                      <Loader className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                    ) : step.state === 'failed' ? (
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <span className="h-1.5 w-1.5 rounded-full bg-current" aria-hidden="true" />
                    )}
                  </span>
                  <span
                    className={`min-w-0 ${step.state === 'todo' ? 'text-slate-600' : 'font-medium text-slate-900'}`}
                  >
                    {step.label}
                    <span className="sr-only">{`: ${step.state === 'todo' ? 'not started' : step.state}`}</span>
                  </span>
                </li>
              ))}
            </ol>
            {update.state === 'queued' && (
              <p className="text-xs text-slate-700">
                {queuedMinutes !== null && queuedMinutes >= 3
                  ? 'The Nova has not picked this up yet. It checks in every few minutes; make sure it is powered and online.'
                  : 'The Nova picks this up the next time it checks in.'}
              </p>
            )}
            {update.state === 'running' && (
              <p className="text-xs text-slate-700">
                The Nova screen shows a progress bar, then it restarts. Keep it plugged in.
              </p>
            )}
            {update.state === 'ok' && (
              <p className="text-xs font-medium text-emerald-800">
                Update finished. Your Nova restarted
                {update.targetVersion ? ` on version ${update.targetVersion}` : ''}.
              </p>
            )}
            {update.state === 'failed' && (
              <p role="alert" className="flex items-start gap-1.5 text-xs font-medium text-red-800">
                <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                {describeUpdateError(update.error)}
              </p>
            )}
          </div>
        )}
      </Panel>

      <Panel className="flex flex-col gap-3">
        <p className="text-sm font-medium text-slate-900">Upload a new image</p>
        <label
          htmlFor="firmware-file"
          onDragOver={(e) => {
            e.preventDefault();
            if (!uploading) setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
          className={`flex min-h-[112px] cursor-pointer flex-col items-center justify-center gap-1.5 rounded-2xl border-2 border-dashed px-4 py-5 text-center transition-colors focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-blue-700 ${
            dragOver ? 'border-blue-600 bg-blue-50' : 'border-slate-300 bg-slate-50 hover:bg-slate-100'
          }`}
        >
          <FileUp className="h-5 w-5 text-slate-700" aria-hidden="true" />
          <span className="text-sm font-semibold text-slate-900">
            {file ? file.name : 'Drop the .bin file here, or tap to choose'}
          </span>
          <span className="text-xs text-slate-600">
            {file ? formatBytes(file.size) : 'Only .bin files, up to 1.9 MB'}
          </span>
          <input
            ref={fileInputRef}
            id="firmware-file"
            type="file"
            accept=".bin,application/octet-stream"
            disabled={uploading}
            onChange={(e) => pickFile(e.target.files?.[0])}
            className="sr-only"
          />
        </label>
        {fileError && (
          <p role="alert" className="text-xs font-medium text-red-800">
            {fileError}
          </p>
        )}

        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
          <div className="flex flex-col gap-1.5">
            <label htmlFor="firmware-version" className="text-xs font-medium text-slate-700">
              Version (optional)
            </label>
            <input
              id="firmware-version"
              value={version}
              maxLength={MAX_VERSION_LENGTH}
              onChange={(e) => setVersion(cleanVersionInput(e.target.value))}
              disabled={uploading}
              placeholder="Read from the file"
              autoComplete="off"
              spellCheck={false}
              className={`${TEXT_INPUT} font-mono`}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="firmware-notes" className="text-xs font-medium text-slate-700">
              Notes (optional)
            </label>
            <input
              id="firmware-notes"
              value={notes}
              maxLength={MAX_NOTES_LENGTH}
              onChange={(e) => setNotes(e.target.value)}
              disabled={uploading}
              placeholder="What changed"
              autoComplete="off"
              className={TEXT_INPUT}
            />
          </div>
        </div>

        {uploading && (
          <div className="flex flex-col gap-1.5">
            <div
              role="progressbar"
              aria-label="Upload progress"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((progress ?? 0) * 100)}
              className="h-2 overflow-hidden rounded-full bg-slate-200"
            >
              <div className="h-full rounded-full bg-blue-700 transition-[width]" style={{ width: `${Math.round((progress ?? 0) * 100)}%` }} />
            </div>
            <p className="font-mono text-xs tabular-nums text-slate-600">Uploading {Math.round((progress ?? 0) * 100)}%</p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-2">
          <button type="button" onClick={() => void startUpload()} disabled={!file || uploading} className={PRIMARY_BUTTON}>
            <FileUp className="h-3.5 w-3.5" aria-hidden="true" />
            {uploading ? 'Uploading...' : 'Upload image'}
          </button>
          {uploading && (
            <button type="button" onClick={() => uploadRef.current?.abort()} className={SMALL_BUTTON}>
              Cancel
            </button>
          )}
        </div>
        <p aria-live="polite" className={`text-xs ${uploadError ? 'font-medium text-red-800' : 'text-emerald-800'}`}>
          {uploadError ?? uploadedNote ?? ''}
        </p>
      </Panel>

      {info?.available && (
        <div className="flex flex-col gap-2">
          {confirmDelete ? (
            <div role="alertdialog" aria-label="Delete firmware image" className="ns-pop flex flex-col gap-3 rounded-2xl border border-red-200 bg-red-50 p-4">
              <p className="text-xs font-medium text-red-900">
                Delete the stored image? The Nova keeps running its current version. You can upload the file again later.
              </p>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void removeImage()} disabled={deleting} className={DANGER_BUTTON}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {deleting ? 'Deleting...' : 'Delete image'}
                </button>
                <button type="button" onClick={() => setConfirmDelete(false)} className={SMALL_BUTTON}>
                  Keep it
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => setConfirmDelete(true)}
              disabled={busy}
              className="inline-flex min-h-[44px] w-fit items-center gap-1.5 rounded-xl px-1 text-xs font-semibold text-red-700 hover:text-red-800 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-700"
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              Delete stored image
            </button>
          )}
          {deleteError && (
            <p role="alert" className="text-xs font-medium text-red-800">
              {deleteError}
            </p>
          )}
        </div>
      )}

      <Panel>
        <h4 className="text-sm font-medium text-slate-900">Where do I get the file?</h4>
        <ol className="mt-2 list-decimal space-y-1.5 pl-5 text-xs leading-normal text-slate-700 marker:font-semibold marker:text-slate-600">
          <li>
            In the Arduino IDE open the Nova sketch and choose <strong>Sketch &gt; Export Compiled Binary</strong>.
          </li>
          <li>
            Open the sketch folder and its <span className="font-mono">build</span> folder. Use the file named like{' '}
            <span className="break-all font-mono">nova.ino.bin</span>.
          </li>
          <li>
            Do <strong>not</strong> use the file with <span className="font-mono">bootloader</span> (or{' '}
            <span className="font-mono">partitions</span>) in its name.
          </li>
        </ol>
        <p className="mt-2.5 text-xs text-slate-600">
          The very first firmware that supports over-the-air updates must be flashed once over USB. After that, updates
          come from here.
        </p>
      </Panel>

      {confirmUpdate && <ConfirmUpdateDialog version={info?.version ?? null} reinstall={relation === 'same'} sending={sending} onCancel={() => setConfirmUpdate(false)} onConfirm={() => void sendUpdate()} />}
    </div>
  );
}

function ConfirmUpdateDialog({
  version,
  reinstall,
  sending,
  onCancel,
  onConfirm,
}: {
  version: string | null;
  reinstall: boolean;
  sending: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    cancelRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  // The settings panel closes on Escape and traps Tab, so this dialog handles both itself.
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (e.key === 'Escape') {
      e.preventDefault();
      onCancel();
    } else if (e.key === 'Tab') {
      e.preventDefault();
      const order = [cancelRef.current, confirmRef.current].filter((el): el is HTMLButtonElement => Boolean(el && !el.disabled));
      if (order.length === 0) return;
      const at = order.indexOf(document.activeElement as HTMLButtonElement);
      const next = (at + (e.shiftKey ? -1 : 1) + order.length) % order.length;
      order[next].focus();
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-900/35 p-4"
      role="presentation"
      onClick={(e) => {
        if (e.target === e.currentTarget) onCancel();
      }}
    >
      <div
        role="alertdialog"
        aria-modal="true"
        aria-labelledby="fw-confirm-title"
        aria-describedby="fw-confirm-body"
        onKeyDown={onKeyDown}
        className="ns-pop w-full max-w-sm rounded-3xl border border-slate-200 bg-white p-5 shadow-2xl"
      >
        <h3 id="fw-confirm-title" className="text-base font-semibold text-slate-900">
          {reinstall ? 'Reinstall' : 'Update'} your Nova{version ? ` ${reinstall ? 'with' : 'to'} ${version}` : ''}?
        </h3>
        <div id="fw-confirm-body" className="mt-2 flex flex-col gap-2 text-xs leading-relaxed text-slate-700">
          <p>The Nova downloads the new firmware and shows a progress bar on its screen, then restarts by itself.</p>
          <p className="font-semibold text-amber-900">Do not unplug it or turn it off until it is back on its main screen.</p>
        </div>
        <div className="mt-4 flex flex-wrap justify-end gap-2">
          <button ref={cancelRef} type="button" onClick={onCancel} className={SMALL_BUTTON}>
            Cancel
          </button>
          <button ref={confirmRef} type="button" onClick={onConfirm} disabled={sending} className={DARK_BUTTON}>
            {sending ? 'Sending...' : reinstall ? 'Reinstall now' : 'Update now'}
          </button>
        </div>
      </div>
    </div>
  );
}
