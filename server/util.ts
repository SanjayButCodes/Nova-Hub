import crypto from 'node:crypto';
import os from 'node:os';

export function sanitizeText(val: unknown, maxLen: number): string {
  if (typeof val !== 'string') return '';
  return val.replace(/\s+/g, ' ').trim().slice(0, maxLen);
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = typeof val === 'number' ? val : Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function isRecord(val: unknown): val is Record<string, unknown> {
  return typeof val === 'object' && val !== null && !Array.isArray(val);
}

export function randomToken(bytes = 32): string {
  return crypto.randomBytes(bytes).toString('base64url');
}

export function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value).digest('hex');
}

// Compares hashes so the check takes the same time whatever the input length.
export function safeEqual(a: string, b: string): boolean {
  const ha = crypto.createHash('sha256').update(a).digest();
  const hb = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(ha, hb);
}

// Characters NFKD cannot decompose; mapped before it so they survive as plain ASCII.
const ASCII_MAP: Record<string, string> = {
  '\u2018': "'",
  '\u2019': "'",
  '\u201C': '"',
  '\u201D': '"',
  '\u2013': '-',
  '\u2014': '-',
  '\u00A0': ' ',
  '\u00F8': 'o',
  '\u00D8': 'O',
  '\u00E6': 'ae',
  '\u00C6': 'AE',
  '\u00DF': 'ss',
  '\u1E9E': 'SS',
  '\u0142': 'l',
  '\u0141': 'L',
  '\u0111': 'd',
  '\u0110': 'D',
  '\u2026': '...',
};
const ASCII_MAP_RE = new RegExp(`[${Object.keys(ASCII_MAP).join('')}]`, 'g');

// The ESP32 LCD only shows plain ASCII, so map common punctuation, then strip emojis and accents.
export function toAscii(text: string, keepAmpersand = false): string {
  return text
    .replace(ASCII_MAP_RE, (ch) => ASCII_MAP[ch])
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .replace(/[\p{Extended_Pictographic}\uFE0F\u200D]/gu, '')
    .replace(/&/g, keepAmpersand ? '&' : 'and')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function truncateAscii(text: string, maxChars: number): string {
  const clean = toAscii(text);
  if (clean.length <= maxChars) return clean;
  if (maxChars <= 3) return clean.slice(0, maxChars);
  return `${clean.slice(0, maxChars - 3).trimEnd()}...`;
}

const VIRTUAL_IFACE_RE = /^(docker|br-|veth|virbr|vboxnet|vmnet|vEthernet|bridge|utun|tailscale|zt)/i;

function addressRank(address: string, ifaceName: string): number {
  const [a, b] = address.split('.').map(Number);
  // Tailscale / carrier-grade NAT (100.64.0.0/10) always comes last.
  if (a === 100 && b >= 64 && b <= 127) return 20;
  let rank = 3;
  if (a === 192 && b === 168) rank = 0;
  else if (a === 10) rank = 1;
  else if (a === 172 && b >= 16 && b <= 31) rank = 2;
  // Docker / VM bridges stay after every normal address.
  if (VIRTUAL_IFACE_RE.test(ifaceName) || (a === 172 && b === 17)) rank += 8;
  return rank;
}

/** True when the app URL is a real public address (a hosted server), not localhost or a home-network address. */
export function isHostedUrl(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname.toLowerCase();
  } catch {
    return false;
  }
  if (host === 'localhost' || host === '[::1]' || host.endsWith('.local')) return false;
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) {
    const [a, b] = host.split('.').map(Number);
    const home =
      a === 10 ||
      a === 127 ||
      (a === 192 && b === 168) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 169 && b === 254) ||
      (a === 100 && b >= 64 && b <= 127);
    return !home;
  }
  return true;
}

/** IPv4 addresses of this computer on the local network, most likely home network first. */
export function lanAddresses(
  interfaces: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces(),
): string[] {
  const found: Array<{ address: string; rank: number }> = [];
  for (const [name, infos] of Object.entries(interfaces)) {
    for (const i of infos ?? []) {
      if (i.family === 'IPv4' && !i.internal) {
        found.push({ address: i.address, rank: addressRank(i.address, name) });
      }
    }
  }
  // Sort is stable: equal ranks keep the OS order.
  return found.sort((x, y) => x.rank - y.rank).map((f) => f.address);
}
