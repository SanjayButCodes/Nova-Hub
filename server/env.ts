import fs from 'node:fs';
import path from 'node:path';
import { parseAppOrigins, parseBackupKeep, parseTrustProxy } from './config';

export interface EnvReport {
  /** Problems that make the server unable to work. It refuses to start. */
  errors: string[];
  /** Things that will work but are probably not what you want. */
  warnings: string[];
}

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]', '::1']);
const MIN_SESSION_SECRET_LENGTH = 32;

function isLocalHost(hostname: string): boolean {
  return LOCAL_HOSTS.has(hostname) || hostname.endsWith('.localhost');
}

/** Checks the settings the server reads and says in plain words what to change. */
export function checkEnv(env: NodeJS.ProcessEnv = process.env, production = false): EnvReport {
  const errors: string[] = [];
  const warnings: string[] = [];
  const value = (name: string) => (env[name] ?? '').trim();

  const portText = value('PORT');
  if (portText && !(/^\d+$/.test(portText) && Number(portText) >= 1 && Number(portText) <= 65535)) {
    errors.push(`PORT is "${portText}" but it must be a number from 1 to 65535. Fix: set PORT=3000 (or remove the line).`);
  }

  let appUrl: URL | null = null;
  const appUrlText = value('APP_URL');
  if (appUrlText) {
    try {
      appUrl = new URL(appUrlText);
      if (appUrl.protocol !== 'http:' && appUrl.protocol !== 'https:') appUrl = null;
    } catch {
      appUrl = null;
    }
    if (!appUrl) {
      errors.push(
        `APP_URL is "${appUrlText}" but it must be a full web address starting with http:// or https://, for example https://nova.example.com. ` +
          'Fix: set APP_URL to the address you type in the browser.',
      );
    }
  }
  const publicHost = appUrl !== null && !isLocalHost(appUrl.hostname);
  const https = appUrl?.protocol === 'https:';
  if (appUrl && (appUrl.pathname !== '/' || appUrl.search)) {
    warnings.push(`APP_URL has a path or query ("${appUrl.pathname}${appUrl.search}"). Only ${appUrl.origin} is used. Remove the rest.`);
  }
  if (publicHost && !https) {
    warnings.push(
      `APP_URL is ${appUrl?.origin}, which is not https. Logins and the device token would travel unencrypted, and Google only accepts https or localhost. ` +
        'Fix: put a reverse proxy with HTTPS in front (README, "Moving to a real host") and use https:// here.',
    );
  }

  const trust = value('TRUST_PROXY');
  if (trust && parseTrustProxy(trust) === null) {
    errors.push(
      `TRUST_PROXY is "${trust}" but it must be a number of proxies (usually 1), true, false, or addresses such as loopback or 172.16.0.0/12. ` +
        'Fix: set TRUST_PROXY=1 when a reverse proxy (Caddy, nginx, a hosting platform) sits in front of the server, otherwise remove it.',
    );
  }
  if (https && production && !trust) {
    warnings.push(
      'APP_URL is https but TRUST_PROXY is not set. Behind a reverse proxy every visitor then looks like the proxy, and the rate limits are shared by everybody. ' +
        'Fix: set TRUST_PROXY=1 if there is a proxy in front of this server.',
    );
  }

  const secret = value('SESSION_SECRET');
  if (secret && secret.length < MIN_SESSION_SECRET_LENGTH) {
    errors.push(
      `SESSION_SECRET is only ${secret.length} characters; use at least ${MIN_SESSION_SECRET_LENGTH}. ` +
        'Fix: run  node -e "console.log(require(\'crypto\').randomBytes(32).toString(\'hex\'))"  and paste the result, or remove SESSION_SECRET to use data/secret.key.',
    );
  }

  const keepText = value('BACKUP_KEEP');
  if (keepText && parseBackupKeep(keepText) === null) {
    errors.push(`BACKUP_KEEP is "${keepText}" but it must be a whole number from 0 to 100. Fix: set BACKUP_KEEP=10 (0 turns backups off).`);
  }

  const badOrigins = parseAppOrigins(env.APP_ORIGINS).invalid;
  if (badOrigins.length > 0) {
    errors.push(
      `APP_ORIGINS has entries that are not origins: ${badOrigins.join(', ')}. ` +
        'Fix: use comma-separated origins without a path, e.g. https://localhost,capacitor://localhost (empty turns the Android app off).',
    );
  }

  const demo = value('DEMO_MODE').toLowerCase() === 'true';
  if (production) {
    const plainHttp = parseAppOrigins(env.APP_ORIGINS).origins.filter((o) => {
      const url = new URL(o);
      return url.protocol === 'http:' && !isLocalHost(url.hostname);
    });
    if (plainHttp.length > 0) {
      warnings.push(
        `APP_ORIGINS has plain http origins: ${plainHttp.join(', ')}. The Android app's Bearer token would travel unencrypted from there. ` +
          'Fix: use https:// origins (or capacitor://localhost) in production.',
      );
    }
  }
  if (demo && publicHost) {
    errors.push(
      'DEMO_MODE=true lets anybody who opens the page sign in without a password, and this server is reachable at a public address. ' +
        'Fix: set DEMO_MODE=false (or remove it) and set up Google sign-in.',
    );
  }

  const clientId = value('GOOGLE_CLIENT_ID');
  const clientSecret = value('GOOGLE_CLIENT_SECRET');
  if (Boolean(clientId) !== Boolean(clientSecret)) {
    errors.push(
      `${clientId ? 'GOOGLE_CLIENT_SECRET' : 'GOOGLE_CLIENT_ID'} is missing. Google sign-in needs both GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET. ` +
        'Fix: copy both from Google Cloud Console (README, step 2), or remove both.',
    );
  } else if (!clientId && !demo) {
    warnings.push(
      'Google sign-in is not set up yet. Fix: fill in GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET (README, step 2), or set DEMO_MODE=true to try the app first.',
    );
  }

  const emails = value('ALLOWED_EMAILS')
    .split(',')
    .map((e) => e.trim())
    .filter(Boolean);
  const badEmails = emails.filter((e) => !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e));
  if (badEmails.length > 0) {
    warnings.push(`ALLOWED_EMAILS has entries that are not email addresses: ${badEmails.join(', ')}. Fix: use comma-separated Google account emails.`);
  }
  if (publicHost && emails.length === 0 && !demo) {
    warnings.push(
      'ALLOWED_EMAILS is empty on a public address: the first Google account that signs in becomes the owner, and that may not be you. ' +
        'Fix: set ALLOWED_EMAILS=you@gmail.com.',
    );
  }

  if (!value('GEMINI_API_KEY')) {
    warnings.push('GEMINI_API_KEY is not set, so the daily briefing is a plain summary. This is optional (README, Settings).');
  }

  return { errors, warnings };
}

export function formatEnvReport(report: EnvReport): string {
  const lines: string[] = [];
  if (report.errors.length > 0) {
    lines.push('Nova Hub cannot start because of these settings:', '');
    for (const e of report.errors) lines.push(`  ERROR  ${e}`, '');
    lines.push('Settings live in the .env file next to package.json, or in the environment of your host. See .env.example.');
  }
  if (report.warnings.length > 0) {
    if (lines.length > 0) lines.push('');
    for (const w of report.warnings) lines.push(`  note   ${w}`);
  }
  return lines.join('\n');
}

/** Returns a plain-words problem, or null when the data folder can be created and written. */
export function checkDataDir(dir: string): string | null {
  const probe = path.join(dir, `.write-test-${process.pid}`);
  try {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    fs.writeFileSync(probe, 'ok');
    fs.rmSync(probe);
    return null;
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code ?? 'unknown error';
    return (
      `DATA_DIR "${dir}" cannot be written (${code}). Nova Hub keeps your Google login and settings there. ` +
      'Fix: choose a folder this user may write to, or on Docker mount a volume at /data and make sure it is owned by the "node" user.'
    );
  }
}
