import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { FirmwareInfo } from '../src/types/hub';
import { isRecord, sanitizeText } from './util';

/** The OTA slot on the Nova is about 1.9 MB with the "Minimal SPIFFS" partition scheme. */
export const MAX_FIRMWARE_BYTES = 1_900_000;
export const MIN_FIRMWARE_BYTES = 100 * 1024;
export const MAX_VERSION_LENGTH = 16;

const IMAGE_MAGIC = 0xe9;
const APP_DESC_MAGIC = 0xabcd5432;
const IMAGE_HEADER_BYTES = 24;
const SEGMENT_HEADER_BYTES = 8;
/** esp_app_desc_t sits at the start of the first segment: 24 + 8 = 32. */
const APP_DESC_OFFSET = IMAGE_HEADER_BYTES + SEGMENT_HEADER_BYTES;
const APP_DESC_VERSION_OFFSET = APP_DESC_OFFSET + 16;
const APP_DESC_VERSION_BYTES = 32;
const HASH_APPENDED_OFFSET = 23;
const DIGEST_BYTES = 32;

const VERSION_PATTERN = /^[0-9A-Za-z._-]{1,16}$/;

export class FirmwareError extends Error {
  constructor(
    message: string,
    readonly status = 400,
  ) {
    super(message);
    this.name = 'FirmwareError';
  }
}

export interface StoredFirmware {
  version: string;
  size: number;
  sha256: string;
  uploadedAt: string;
  notes: string | null;
}

export const NO_FIRMWARE: FirmwareInfo = {
  available: false,
  version: null,
  size: 0,
  sha256: null,
  uploadedAt: null,
  notes: null,
};

/** Returns a clean version string, or '' when the text holds anything but letters, digits, dot, dash and underscore. */
export function parseVersion(raw: unknown): string {
  return typeof raw === 'string' && VERSION_PATTERN.test(raw.trim()) ? raw.trim() : '';
}

/** Version text in the image's app description with unusable characters dropped. */
function embeddedVersion(image: Buffer): string {
  const field = image.subarray(APP_DESC_VERSION_OFFSET, APP_DESC_VERSION_OFFSET + APP_DESC_VERSION_BYTES);
  const end = field.indexOf(0);
  const text = field.subarray(0, end < 0 ? field.length : end).toString('latin1');
  return text.replace(/[^0-9A-Za-z._-]/g, '').slice(0, MAX_VERSION_LENGTH);
}

const NOT_AN_APP =
  'This is not a plain Nova app image (it may be a bootloader, partition table or merged image). ' +
  'In the Arduino IDE use Sketch > Export Compiled Binary and upload the file named like nova.ino.bin, ' +
  'not the one with "bootloader" or "merged" in its name.';

/** Checks that `image` is an ESP32 application image that is complete. Returns the problem, or null when it looks fine. */
export function checkImage(image: Buffer): string | null {
  if (image.length === 0) return 'The upload is empty.';
  if (image.length > MAX_FIRMWARE_BYTES) {
    return `The image is ${image.length} bytes; the Nova can take at most ${MAX_FIRMWARE_BYTES}.`;
  }
  if (image[0] !== IMAGE_MAGIC) return 'This is not an ESP32 firmware image (the first byte must be 0xE9).';
  if (image.length < MIN_FIRMWARE_BYTES) {
    return `The image is only ${image.length} bytes; a Nova app is at least ${MIN_FIRMWARE_BYTES}. ${NOT_AN_APP}`;
  }

  const segments = image[1];
  if (segments < 1 || segments > 16) return NOT_AN_APP;
  let offset = IMAGE_HEADER_BYTES;
  for (let i = 0; i < segments; i++) {
    if (offset + SEGMENT_HEADER_BYTES > image.length) return 'The image is cut off (the segment list is incomplete).';
    offset += SEGMENT_HEADER_BYTES + image.readUInt32LE(offset + 4);
    if (offset > image.length) return 'The image is cut off. Upload the complete file.';
  }
  if (image.readUInt32LE(APP_DESC_OFFSET) !== APP_DESC_MAGIC) return NOT_AN_APP;

  // The checksum byte closes a block of 16 bytes.
  const hashed = Math.ceil((offset + 1) / 16) * 16;
  const hashAppended = image[HASH_APPENDED_OFFSET] === 1;
  const end = hashed + (hashAppended ? DIGEST_BYTES : 0);
  if (image.length < end) return 'The image is cut off. Upload the complete file.';
  if (hashAppended && image.length === end) {
    const digest = crypto.createHash('sha256').update(image.subarray(0, hashed)).digest();
    if (!digest.equals(image.subarray(hashed, end))) return 'The image is damaged (its own checksum does not match).';
  }
  return null;
}

/** One firmware image in DATA_DIR/firmware: nova.bin plus meta.json. */
export class FirmwareStore {
  private readonly dir: string;

  constructor(dataDir: string) {
    this.dir = path.join(dataDir, 'firmware');
  }

  private get binFile(): string {
    return path.join(this.dir, 'nova.bin');
  }

  private get metaFile(): string {
    return path.join(this.dir, 'meta.json');
  }

  private readMeta(): StoredFirmware | null {
    try {
      const raw: unknown = JSON.parse(fs.readFileSync(this.metaFile, 'utf8'));
      if (!isRecord(raw)) return null;
      const { version, size, sha256, uploadedAt, notes } = raw;
      if (
        typeof version !== 'string' ||
        typeof size !== 'number' ||
        typeof sha256 !== 'string' ||
        !/^[0-9a-f]{64}$/.test(sha256) ||
        typeof uploadedAt !== 'string'
      ) {
        return null;
      }
      return { version, size, sha256, uploadedAt, notes: typeof notes === 'string' && notes ? notes : null };
    } catch {
      return null;
    }
  }

  info(): FirmwareInfo {
    const meta = this.readMeta();
    if (!meta) return { ...NO_FIRMWARE };
    try {
      if (fs.statSync(this.binFile).size !== meta.size) return { ...NO_FIRMWARE };
    } catch {
      return { ...NO_FIRMWARE };
    }
    return { available: true, ...meta };
  }

  /** The image and its details, or null when nothing is stored or the files do not belong together. */
  read(): { meta: StoredFirmware; data: Buffer } | null {
    const meta = this.readMeta();
    if (!meta) return null;
    try {
      const data = fs.readFileSync(this.binFile);
      const sha256 = crypto.createHash('sha256').update(data).digest('hex');
      return data.length === meta.size && sha256 === meta.sha256 ? { meta, data } : null;
    } catch {
      return null;
    }
  }

  /** Validates and stores an image, replacing any older one. `version` may be empty when the image carries one. */
  save(image: Buffer, versionParam: unknown, notesParam: unknown, now = new Date()): FirmwareInfo {
    const problem = checkImage(image);
    if (problem) throw new FirmwareError(problem, image.length > MAX_FIRMWARE_BYTES ? 413 : 400);

    let version = '';
    if (typeof versionParam === 'string' && versionParam.trim() !== '') {
      version = parseVersion(versionParam);
      if (!version) {
        throw new FirmwareError(
          `The version may only use letters, digits, dot, dash and underscore (at most ${MAX_VERSION_LENGTH} characters).`,
        );
      }
    } else {
      version = embeddedVersion(image);
      if (!version) throw new FirmwareError('Give a version, for example ?version=1.2');
    }

    const notes = sanitizeText(notesParam, 200);
    const meta: StoredFirmware = {
      version,
      size: image.length,
      sha256: crypto.createHash('sha256').update(image).digest('hex'),
      uploadedAt: now.toISOString(),
      notes: notes || null,
    };

    fs.mkdirSync(this.dir, { recursive: true, mode: 0o700 });
    const suffix = `${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;
    const binTmp = `${this.binFile}.${suffix}`;
    const metaTmp = `${this.metaFile}.${suffix}`;
    try {
      fs.writeFileSync(binTmp, image, { mode: 0o600 });
      fs.writeFileSync(metaTmp, `${JSON.stringify(meta, null, 2)}\n`, { mode: 0o600 });
      // Image first: a reader that sees the old meta with the new image rejects the pair (size and hash differ).
      fs.renameSync(binTmp, this.binFile);
      fs.renameSync(metaTmp, this.metaFile);
    } finally {
      fs.rmSync(binTmp, { force: true });
      fs.rmSync(metaTmp, { force: true });
    }
    return { available: true, ...meta };
  }

  remove(): void {
    fs.rmSync(this.metaFile, { force: true });
    fs.rmSync(this.binFile, { force: true });
  }
}
