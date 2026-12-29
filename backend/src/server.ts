import { Pool } from 'pg';
import { PgBoss } from 'pg-boss';

import { createAiService } from './ai-service.js';
import { createApp } from './app.js';
import { createNotifier, webPushChannel } from './notifier.js';
import { PLAN_QUEUE, planQueue } from './plan.js';
import { ownerPush } from './push-owner.js';
import { reportQueues } from './reports.js';
import { createPush, createReviewReader, pushLog, reviewPushQueue } from './review-push.js';
import { backgroundJobs, shutdownOnce } from './runtime.js';
import { listenHost, sharedAuth } from './standard/auth.js';
import { createPool } from './standard/db.js';
import { jobBossOptions, type Jobs, jobsModeFromEnv, logJob, startJobs } from './standard/jobs.js';

const databaseUrl = process.env.DATABASE_URL;
if (!databaseUrl) throw new Error('DATABASE_URL is required');
// createPool adds the error listeners: a lost connection, idle or inside a transaction, is logged, not a crash.
const pool = createPool(new Pool({ connectionString: databaseUrl }));
const port = Number(process.env.PORT ?? 3115);
// The shared sign-in: open without AUTH_INTERNAL_URL only in explicit local mode (#667), which also keeps the
// listener on 127.0.0.1 (listenHost) so another machine on the network cannot reach the open API.
const auth = sharedAuth();
const host = listenHost(auth !== undefined);
// Without the shared sign-in this is a local or test server (the e2e API, a dev run): no jobs unless JOBS_MODE says so.
const mode = process.env.JOBS_MODE || auth ? jobsModeFromEnv() : 'off';
const jobs = backgroundJobs(mode);
// Web Push (#8) needs the three VAPID values (a user step); without them, or with a malformed one, push is off and the job marks nothing.
const push = createPush();
const jobPush = ownerPush(push, process.env.OWNER_USER_ID);
// Notifications (#37): the notifier queues its deliveries on the jobs once they run.
let running: Jobs | undefined;
const notifier = createNotifier({
  pool,
  channels: jobPush ? [webPushChannel(pool, jobPush.send, pushLog)] : [],
  enqueue: async (...job) => {
    if (!running) throw new Error('Background jobs are not running yet');
    return running.send(...job);
  },
});
// The apps' plans and the weekly review come from shared-ai with this app's service token (AI_SERVICE_URL and
// AI_SERVICE_TOKEN, a user step: an entry `home:<token>` in shared-ai's AI_SERVICE_TOKENS). Without the token the
// Schedule screen says so and the review push is off.
const service = process.env.AI_SERVICE_TOKEN
  ? createAiService({
      url: process.env.AI_SERVICE_URL || 'http://shared-ai-api:3111',
      token: process.env.AI_SERVICE_TOKEN,
    })
  : undefined;
/** What the jobs need that work for the owner. Without the token or the owner's id they do nothing. */
const ownerJobs = {
  pool,
  service,
  ownerUserId: process.env.OWNER_USER_ID?.trim() || undefined,
  notify: jobPush && notifier.notify,
};
/** After a rule change. The Schedule screen plans again as well, so a job that cannot be queued is only logged. */
const replan = (userId: string) =>
  void running?.send(PLAN_QUEUE, { userId }, { key: userId }).catch((error: unknown) =>
    logJob({
      level: 'error',
      event: 'plan_not_queued',
      message: error instanceof Error ? error.message : 'unknown error',
    }),
  );
const server = createApp(pool, {
  auth,
  push,
  jobsStatus: jobs.status,
  service,
  replan,
  toolsPublicKey: process.env.AI_TOOLS_PUBLIC_KEY,
}).listen(port, host, () => console.log(`API http://${host}:${port}`));
// Jobs start after the API listens; a start-up failure is logged and the API keeps serving, and a failed start is
// retried with a new PgBoss a few times (runtime.ts).
void jobs.start(
  () => new PgBoss(jobBossOptions(databaseUrl)),
  async (boss) => {
    running = await startJobs(
      boss,
      [
        reviewPushQueue(
          pool,
          service && createReviewReader(service),
          jobPush && ((notification) => notifier.notify(jobPush.ownerUserId, notification)),
          logJob,
          { cron: process.env.REVIEW_PUSH_CRON },
        ),
        planQueue(ownerJobs),
        ...reportQueues(ownerJobs),
        notifier.queue,
      ],
      { mode },
    );
    return running;
  },
);
const shutdown = shutdownOnce(server, jobs, pool);
process.on('SIGTERM', () => void shutdown());
process.on('SIGINT', () => void shutdown());
