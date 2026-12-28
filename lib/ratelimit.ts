import { query } from './db';

export async function rateLimit(key: string, limit: number, seconds: number) {
  const [row] = await query<{ hits: number }>(
    `INSERT INTO rate_limits(key,hits,expires_at) VALUES($1,1,now()+make_interval(secs=>$2))
     ON CONFLICT(key) DO UPDATE SET
       hits=CASE WHEN rate_limits.expires_at<=now() THEN 1 ELSE least(rate_limits.hits+1,$3) END,
       expires_at=CASE WHEN rate_limits.expires_at<=now() THEN excluded.expires_at ELSE rate_limits.expires_at END
     RETURNING hits`, [key, seconds, limit + 1],
  );
  return row.hits <= limit;
}
