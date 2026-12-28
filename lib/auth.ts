import { createHash, createHmac, randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { hexSecret, openDashboard, passwordFingerprint, passwordHashPattern, sessionSecret } from './config';

const derive = promisify(scrypt);
export const SESSION_COOKIE = 'replyhub_session'; // Kept for existing installations.
export const SESSION_SECONDS = 7 * 24 * 3600;
export const secureCookie = () => process.env.NODE_ENV === 'production';

export async function validPassword(password: string) {
  const configured = process.env.ADMIN_PASSWORD_HASH;
  if (!password || Buffer.byteLength(password) > 1024) return false;
  let expected: Buffer;
  if (configured !== undefined) {
    const match = passwordHashPattern.exec(configured);
    if (!match) return false;
    const [, salt, hash] = match;
    expected = Buffer.from(createHash('sha256').update(await derive(password, Buffer.from(salt, 'hex'), 64) as Buffer).digest());
    const wanted = Buffer.from(createHash('sha256').update(Buffer.from(hash, 'hex')).digest());
    return timingSafeEqual(expected, wanted);
  }
  const plain = process.env.SANYCHAT_PASSWORD;
  if (!plain || plain.length < 10) return false;
  const actual = createHash('sha256').update(password).digest();
  expected = createHash('sha256').update(plain).digest();
  return timingSafeEqual(actual, expected);
}

function signature(claim: string) {
  const secret = sessionSecret();
  if (!secret || !hexSecret(secret)) return null;
  return createHmac('sha256', Buffer.from(secret, 'hex'))
    .update(`replyhub-owner:${claim}:${passwordFingerprint()}`).digest('base64url');
}

export function issueSession() {
  const claim = `${Math.floor(Date.now() / 1000) + SESSION_SECONDS}.${randomBytes(16).toString('hex')}`;
  const signed = signature(claim);
  if (!signed) throw new Error('SESSION_SECRET is required');
  return `${claim}.${signed}`;
}

export function validSession(token?: string) {
  const match = /^(\d{10})\.([a-f0-9]{32})\.([\w-]{43})$/.exec(token ?? '');
  if (!match || Number(match[1]) <= Date.now() / 1000) return false;
  const expected = signature(`${match[1]}.${match[2]}`);
  return Boolean(expected && timingSafeEqual(Buffer.from(match[3]), Buffer.from(expected)));
}

export function requestIsOwner(request: Request) {
  if (openDashboard()) return true;
  const token = request.headers.get('cookie')?.split(';').map(part => part.trim())
    .find(part => part.startsWith(`${SESSION_COOKIE}=`))?.slice(SESSION_COOKIE.length + 1);
  return validSession(token);
}

export async function signedIn() {
  if (openDashboard()) return true;
  return validSession((await cookies()).get(SESSION_COOKIE)?.value);
}

export async function requireOwner() {
  if (!await signedIn()) redirect('/login');
}

export function validCron(request: Request) {
  const secret = process.env.CRON_SECRET;
  if (secret === undefined || secret === '') return false;
  if (!hexSecret(secret)) return false;
  const hash = (value: string) => createHash('sha256').update(value).digest();
  return timingSafeEqual(hash(request.headers.get('authorization') ?? ''), hash(`Bearer ${secret}`));
}
