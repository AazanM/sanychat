import { spawnSync } from 'node:child_process';

if (!process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
  console.error('Add the Neon database under Storage in your Vercel project, then redeploy.');
  process.exit(1);
}
for (const args of [['run', 'migrate'], ['run', 'build']]) {
  const result = spawnSync('npm', args, { stdio: 'inherit', shell: process.platform === 'win32' });
  if (result.status !== 0) process.exit(result.status ?? 1);
}
