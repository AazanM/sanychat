import { createHash, hkdfSync } from 'node:crypto';
import { query } from './db';

export const WORKSPACE_ID = '00000000-0000-4000-8000-000000000001';
export const VERSION = '0.1.0';
export const databaseUrl = () => process.env.DATABASE_URL || process.env.POSTGRES_URL;
export const passwordHashPattern = /^scrypt\$([a-f0-9]{32})\$([a-f0-9]{128})$/i;
export const hexSecret = (value?: string | null) => /^[a-f0-9]{64}$/i.test(value ?? '');

function derivedSecret(purpose: 'encryption' | 'session') {
  const raw = databaseUrl();
  if (!raw) return null;
  try {
    const password = decodeURIComponent(new URL(raw).password);
    if (password.length < 12) return null;
    return Buffer.from(hkdfSync('sha256', password, 'sanychat-v1', purpose, 32)).toString('hex');
  } catch {
    return null;
  }
}

function secret(name: 'ENCRYPTION_KEY' | 'SESSION_SECRET', purpose: 'encryption' | 'session') {
  const explicit = process.env[name];
  if (explicit !== undefined) return hexSecret(explicit) ? explicit : null;
  return derivedSecret(purpose);
}

export const encryptionKey = () => secret('ENCRYPTION_KEY', 'encryption');
export const sessionSecret = () => secret('SESSION_SECRET', 'session');
export const passwordConfigured = () => process.env.ADMIN_PASSWORD_HASH !== undefined ||
  Boolean(process.env.SANYCHAT_PASSWORD && process.env.SANYCHAT_PASSWORD.length >= 10);
export const openDashboard = () => process.env.OPEN_DASHBOARD === 'true' && process.env.ADMIN_PASSWORD_HASH === undefined && process.env.SANYCHAT_PASSWORD === undefined;

function validOrigin(value: string | undefined, httpsOnly: boolean) {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.origin === value && url.username === '' && url.password === '' &&
      (httpsOnly ? url.protocol === 'https:' : url.protocol === 'https:' ||
        (process.env.NODE_ENV !== 'production' && url.protocol === 'http:')) ? value : null;
  } catch {
    return null;
  }
}

export function appOrigin() {
  const explicit = process.env.APP_ORIGIN;
  if (explicit !== undefined) return validOrigin(explicit, false);
  const production = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  return production ? validOrigin(`https://${production}`, true) : null;
}

export async function sendsEnabled(): Promise<boolean> {
  const explicit = process.env.SENDS_ENABLED;
  if (explicit !== undefined && explicit !== '') return explicit === 'true';
  try {
    const [row] = await query<{ sending_enabled: boolean }>(
      'SELECT sending_enabled FROM sanychat_settings WHERE workspace_id=$1', [WORKSPACE_ID]);
    return row?.sending_enabled === true;
  } catch {
    return false;
  }
}

export function validEnvironment() {
  const adminHash = process.env.ADMIN_PASSWORD_HASH;
  const plainPassword = process.env.SANYCHAT_PASSWORD;
  const passwordOk = adminHash !== undefined ? passwordHashPattern.test(adminHash) : Boolean(plainPassword && plainPassword.length >= 10);
  const cron = process.env.CRON_SECRET;
  return Boolean(appOrigin() && encryptionKey() && sessionSecret() && (cron === undefined || hexSecret(cron)) &&
    (passwordOk || openDashboard()) &&
    (process.env.SENDS_ENABLED === undefined || process.env.SENDS_ENABLED === '' || /^(true|false)$/.test(process.env.SENDS_ENABLED)) &&
    (process.env.NODE_ENV !== 'production' || databaseUrl()));
}

export const passwordFingerprint = () => {
  const hash = process.env.ADMIN_PASSWORD_HASH;
  if (hash !== undefined) return hash;
  const password = process.env.SANYCHAT_PASSWORD;
  return password ? createHash('sha256').update(password).digest('hex') : '';
};
