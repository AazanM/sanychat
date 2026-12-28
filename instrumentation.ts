export function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs' && process.env.NODE_ENV === 'production' &&
    process.env.NEXT_PHASE !== 'phase-production-build' && !process.env.DATABASE_URL && !process.env.POSTGRES_URL) {
    throw new Error('SanyChat requires DATABASE_URL or POSTGRES_URL in production.');
  }
}
