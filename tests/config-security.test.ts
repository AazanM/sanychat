import { createHash, hkdfSync, scryptSync } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptionKey, openDashboard, sessionSecret } from '../lib/config';
import { issueSession, validPassword, validSession } from '../lib/auth';
import { encryptToken, decryptToken } from '../lib/instagram/crypto';
import * as db from '../lib/db';
import { sendsEnabled } from '../lib/config';

afterEach(() => vi.unstubAllEnvs());

describe('central secrets and passwords', () => {
  it('derives stable, distinct purpose keys from the decoded database password', () => {
    vi.stubEnv('DATABASE_URL', 'postgres://user:my%20long%20database%20password@host/db');
    vi.stubEnv('POSTGRES_URL', '');
    delete process.env.ENCRYPTION_KEY;
    delete process.env.SESSION_SECRET;
    const passwordPart = 'my long database password';
    expect(encryptionKey()).toBe(Buffer.from(hkdfSync('sha256', passwordPart, 'sanychat-v1', 'encryption', 32)).toString('hex'));
    expect(sessionSecret()).toBe(Buffer.from(hkdfSync('sha256', passwordPart, 'sanychat-v1', 'session', 32)).toString('hex'));
    expect(encryptionKey()).not.toBe(sessionSecret());
  });

  it('does not fall back from malformed explicit secrets', () => {
    vi.stubEnv('DATABASE_URL', 'postgres://u:long-database-password@host/db');
    vi.stubEnv('ENCRYPTION_KEY', 'bad');
    vi.stubEnv('SESSION_SECRET', 'bad');
    expect(encryptionKey()).toBeNull();
    expect(sessionSecret()).toBeNull();
  });

  it('preserves legacy hash login and legacy token encryption', async () => {
    const password = 'legacy owner password';
    const salt = Buffer.alloc(16, 4);
    vi.stubEnv('ADMIN_PASSWORD_HASH', `scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`);
    vi.stubEnv('SANYCHAT_PASSWORD', '');
    vi.stubEnv('SESSION_SECRET', '23'.repeat(32));
    vi.stubEnv('ENCRYPTION_KEY', '01'.repeat(32));
    const token = issueSession();
    expect(await validPassword(password)).toBe(true);
    expect(validSession(token)).toBe(true);
    expect(decryptToken(encryptToken('legacy token'))).toBe('legacy token');
  });

  it('uses a new plain password, rejects short values, and signs the password in use', async () => {
    delete process.env.ADMIN_PASSWORD_HASH;
    vi.stubEnv('SANYCHAT_PASSWORD', 'short');
    vi.stubEnv('SESSION_SECRET', '23'.repeat(32));
    expect(await validPassword('short')).toBe(false);
    vi.stubEnv('SANYCHAT_PASSWORD', 'new owner password');
    expect(await validPassword('new owner password')).toBe(true);
    const token = issueSession();
    vi.stubEnv('SANYCHAT_PASSWORD', 'changed owner password');
    expect(validSession(token)).toBe(false);
  });

  it('does not open the dashboard when either password variable is present', () => {
    vi.stubEnv('OPEN_DASHBOARD', 'true');
    delete process.env.ADMIN_PASSWORD_HASH;
    delete process.env.SANYCHAT_PASSWORD;
    expect(openDashboard()).toBe(true);
    vi.stubEnv('SANYCHAT_PASSWORD', 'short');
    expect(openDashboard()).toBe(false);
  });

  it('keeps database sending off by default and on database errors', async () => {
    delete process.env.SENDS_ENABLED;
    const query = vi.spyOn(db, 'query').mockResolvedValueOnce([{ sending_enabled: false }]).mockRejectedValueOnce(new Error('offline'));
    expect(await sendsEnabled()).toBe(false);
    expect(await sendsEnabled()).toBe(false);
    query.mockRestore();
  });

  it('refuses development database use without a URL or explicit local override', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    vi.stubEnv('DATABASE_URL', '');
    vi.stubEnv('POSTGRES_URL', '');
    delete process.env.SANYCHAT_LOCAL_DEV;
    await expect(db.query('SELECT 1')).rejects.toThrow('SanyChat runs on Vercel with its own Postgres database. Use the Deploy button in README.md. (Developers of SanyChat itself: set SANYCHAT_LOCAL_DEV=1.)');
  });
});
