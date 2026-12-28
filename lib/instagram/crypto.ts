import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { encryptionKey, hexSecret } from '../config';

function key() {
  const raw = encryptionKey();
  if (!raw || !hexSecret(raw)) throw new Error('ENCRYPTION_KEY must contain 64 hex characters');
  return Buffer.from(raw, 'hex');
}

export function encryptToken(token: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(token, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), data].map(part => part.toString('base64url')).join('.');
}

export function decryptToken(value: string) {
  const [iv, tag, data, extra] = value.split('.');
  if (!iv || !tag || !data || extra !== undefined) throw new Error('Invalid encrypted value');
  const ivBytes = Buffer.from(iv, 'base64url');
  const tagBytes = Buffer.from(tag, 'base64url');
  if (ivBytes.length !== 12 || tagBytes.length !== 16) throw new Error('Invalid encrypted value');
  const decipher = createDecipheriv('aes-256-gcm', key(), ivBytes);
  decipher.setAuthTag(tagBytes);
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64url')), decipher.final()]).toString('utf8');
}
