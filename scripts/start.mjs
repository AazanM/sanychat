import { spawn } from 'node:child_process';

if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL && process.env.SANYCHAT_LOCAL_DEV !== '1' && process.env.SANYCHAT_SEED_DEMO !== '1') {
  console.error('SanyChat runs on Vercel with its own Postgres database. Use the Deploy button in README.md. (Developers of SanyChat itself: set SANYCHAT_LOCAL_DEV=1.)');
  process.exit(1);
}
const server = spawn(process.execPath, ['node_modules/next/dist/bin/next', 'start', ...process.argv.slice(2)], { stdio: 'inherit' });
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => server.kill(signal));
server.on('error', () => { process.exitCode = 1; });
server.on('exit', code => { process.exitCode = code ?? 1; });
