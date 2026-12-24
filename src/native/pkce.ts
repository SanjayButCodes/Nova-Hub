/** PKCE (RFC 7636) helpers for the app sign-in. Pure: no storage, no plugins. */

/** A started sign-in is only honoured for this long. */
export const PKCE_MAX_AGE_MS = 10 * 60 * 1000;

export interface PendingPkce {
  verifier: string;
  /** Epoch ms when the sign-in was started. */
  at: number;
}

export function base64UrlEncode(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** 32 random bytes as base64url: a 43-character verifier. */
export function generateVerifier(crypto: Pick<Crypto, 'getRandomValues'> = globalThis.crypto): string {
  if (!crypto?.getRandomValues) throw new Error('Secure random numbers are not available on this device.');
  return base64UrlEncode(crypto.getRandomValues(new Uint8Array(32)));
}

/** base64url(SHA-256(verifier)), 43 characters. */
export async function challengeFromVerifier(
  verifier: string,
  subtle: Pick<SubtleCrypto, 'digest'> | undefined = globalThis.crypto?.subtle,
): Promise<string> {
  if (!subtle?.digest) throw new Error('Secure sign-in needs a secure (HTTPS) app context, which is not available here.');
  const digest = await subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  return base64UrlEncode(new Uint8Array(digest));
}

/** Reads a stored entry; anything malformed counts as no entry. */
export function parsePending(raw: string | null | undefined): PendingPkce | null {
  if (!raw) return null;
  try {
    const value = JSON.parse(raw) as Partial<PendingPkce> | null;
    if (!value || typeof value.verifier !== 'string' || typeof value.at !== 'number') return null;
    return { verifier: value.verifier, at: value.at };
  } catch {
    return null;
  }
}

/** True when the entry exists, is not from the future, and is younger than the limit. */
export function isPendingFresh(entry: PendingPkce | null, now: number, maxAgeMs: number = PKCE_MAX_AGE_MS): entry is PendingPkce {
  if (!entry || !/^[A-Za-z0-9_-]{43}$/.test(entry.verifier)) return false;
  const age = now - entry.at;
  return Number.isFinite(age) && age >= 0 && age < maxAgeMs;
}
