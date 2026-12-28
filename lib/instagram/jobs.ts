import { query, tx, type Queryable } from '../db';

type Job = { id: string; workspace_id: string; kind: string; payload: unknown; attempts: number; locked_until: Date };

export async function enqueueJob(workspaceId: string, kind: string, payload: unknown, idempotencyKey: string,
  runAt = new Date(), db: Queryable = { query }) {
  await db.query(`INSERT INTO instagram_jobs(workspace_id,kind,payload,idempotency_key,run_at)
    VALUES($1,$2,$3,$4,$5) ON CONFLICT(workspace_id,idempotency_key) DO NOTHING`,
  [workspaceId, kind, JSON.stringify(payload), idempotencyKey, runAt]);
}

export async function claimJobs(limit = 1) {
  return tx(async db => {
    const jobs = await db.query<Job>(`SELECT * FROM instagram_jobs
      WHERE run_at<=now() AND (locked_until IS NULL OR locked_until<now())
      ORDER BY run_at LIMIT $1 FOR UPDATE SKIP LOCKED`, [limit]);
    for (const job of jobs) {
      await db.query(`UPDATE instagram_jobs SET locked_until=now()+interval '90 seconds',
        attempts=attempts+1 WHERE id=$1`, [job.id]);
    }
    return jobs;
  });
}

async function finishJob(job: Job) {
  await query('DELETE FROM instagram_jobs WHERE id=$1 AND attempts=$2', [job.id, job.attempts + 1]);
}

async function failJob(job: Job, error: unknown) {
  await query(`UPDATE instagram_jobs SET locked_until=NULL,last_error=$2,run_at=now()+make_interval(secs=>$3)
    WHERE id=$1 AND attempts=$4`, [job.id, String(error).slice(0, 1000),
    Math.min(3600, 15 * 2 ** Math.min(job.attempts, 8)), job.attempts + 1]);
}

export async function drainQueue(limit = 25, deadline = Infinity) {
  const { handleJob } = await import('./engine');
  let claimed = 0;
  let completed = 0;
  while (claimed < limit && Date.now() <= deadline) {
    const [job] = await claimJobs();
    if (!job) break;
    claimed++;
    try {
      await handleJob(job);
      await finishJob(job);
      completed++;
    } catch (error) {
      await failJob(job, error);
    }
  }
  return { claimed, completed };
}

async function nextRunAt() {
  const [row] = await query<{ run_at: Date | null }>(`SELECT MIN(run_at) AS run_at FROM instagram_jobs
    WHERE locked_until IS NULL OR locked_until<now()`);
  return row?.run_at ? new Date(row.run_at) : null;
}

export async function drainWithin(maxWaitMs = 45_000, waitForFuture = true) {
  const deadline = Date.now() + maxWaitMs;
  let claimed = 0;
  let completed = 0;
  let passes = 0;
  while (Date.now() <= deadline) {
    const result = await drainQueue(25, deadline);
    claimed += result.claimed;
    completed += result.completed;
    passes++;
    const due = await nextRunAt();
    if (!due) break;
    const wait = due.getTime() - Date.now();
    if (Date.now() + Math.max(0, wait) > deadline || (wait > 0 && !waitForFuture)) break;
    if (wait > 0) await new Promise(resolve => setTimeout(resolve, wait + 25));
  }
  return { claimed, completed, passes };
}
