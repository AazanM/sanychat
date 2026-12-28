import { randomBytes, randomInt, scryptSync } from 'node:crypto';

const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
const password = Array.from({ length: 24 }, () => alphabet[randomInt(alphabet.length)]).join('');
const salt = randomBytes(16);
console.log('Save this owner password in your password manager.');
console.log(password);
console.log('\nCopy these four values to your deployment environment.');
for (const name of ['ENCRYPTION_KEY', 'CRON_SECRET', 'SESSION_SECRET']) {
  console.log(`${name}=${randomBytes(32).toString('hex')}`);
}
console.log(`ADMIN_PASSWORD_HASH=scrypt$${salt.toString('hex')}$${scryptSync(password, salt, 64).toString('hex')}`);
