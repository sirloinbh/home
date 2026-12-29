import { meHandler } from '@sirloinbh/auth-client';
import express from 'express';
import type { Pool } from 'pg';
import { types } from 'pg';

import type { AiService } from './ai-service.js';
import { planTools } from './ai-tools.js';
import { pushLog } from './review-push.js';
import { registerHealthRoutes } from './routes/health.js';
import { registerNotificationRoutes } from './routes/notifications.js';
import { registerPlanRoutes } from './routes/plan.js';
import { registerReportRoutes } from './routes/reports.js';
import { registerRuleRoutes } from './routes/rules.js';
import { registerScheduleRoutes } from './routes/schedule.js';
import { createErrorHandler, notFound, requestLog } from './routes/shared.js';
import { setInt8Parser } from './standard/db.js';
import { apiRateLimit } from './standard/rate-limit.js';
import { registerToolRoutes } from './standard/tools.js';
import { userIdOf } from './standard/user-data.js';
import { registerPushRoutes, type SendPush, type VapidConfig } from './standard/web-push.js';

// BIGINT ids come back as numbers, and a value above 2^53 throws (ADR-0025, docs/conventions/pg-ids-and-rows.md).
setInt8Parser(types);
// DATE columns stay `YYYY-MM-DD` strings instead of being shifted through JS Date.
types.setTypeParser(1082, (value) => value);

// Feature routes live in routes/<feature>.ts as register<Feature>Routes(app, pool) and are added
// here. Each new route also needs an entry in openapi.ts (`npm run openapi -w backend`).
export function createApp(
  pool: Pool,
  options: {
    auth?: express.RequestHandler;
    push?: { vapid: VapidConfig; send: SendPush };
    jobsStatus?: express.RequestHandler;
    /** shared-ai's service API; left out, the schedule says it is not connected. */
    service?: AiService;
    /** Queues a new plan after a rule changed. */
    replan?: (userId: string) => void;
    /** shared-ai's public key; left out, the AI tools are not served. */
    toolsPublicKey?: string | undefined;
  } = {},
) {
  const app = express();
  app.disable('x-powered-by');
  // First, so every request, a 401 from the sign-in included, gets a request ID and one log line (#552).
  app.use(requestLog);
  // Middleware order (#678): request log, rate limit, body parser, sign-in, routes, notFound, errorHandler.
  // The limit counts each client IP (trust proxy 1 + X-Forwarded-For from nginx), so it sits before any work.
  apiRateLimit(app);
  app.use(express.json({ limit: '256kb' }));
  // The shared sign-in (ADR-0015) guards every /api route except /api/health, before any route registers.
  if (options.auth) app.use('/api', options.auth);
  app.get('/api/me', meHandler);
  registerHealthRoutes(app, pool);
  // Without the shared sign-in (local mode, 127.0.0.1 only, see server.ts) there is one stand-in user.
  const userOf = options.auth ? userIdOf : () => 'local';
  registerRuleRoutes(app, pool, userOf, options.replan);
  registerNotificationRoutes(app, pool, userOf);
  registerScheduleRoutes(app, pool, userOf, options.service);
  registerPlanRoutes(app, pool, userOf, options.service);
  registerReportRoutes(app, pool, userOf);
  registerPushRoutes(app, {
    db: pool,
    vapid: options.push?.vapid,
    send: options.push?.send,
    log: pushLog,
  });
  // Job queues, recent runs and dead letters, behind the sign-in above (ADR-0018).
  if (options.jobsStatus) app.get('/api/jobs/status', options.jobsStatus);
  // The AI tools (#35) for shared-ai, outside /api: nginx does not forward them, and a signed call token guards them.
  registerToolRoutes(app, {
    app: 'home',
    tools: planTools({ pool, service: options.service }),
    pool,
    publicKey: options.toolsPublicKey,
    requireBinding: true,
  });
  app.use('/api', notFound);
  app.use(createErrorHandler({ fields: true })); // fields: a validation 400 also lists the invalid fields by path (#674)
  return app;
}
