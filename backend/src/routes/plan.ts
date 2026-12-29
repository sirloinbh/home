import type express from 'express';

import type { AiService } from '../ai-service.js';
import { planAnswerSchema } from '../contract.js';
import { answerBlocks, makePlan } from '../plan.js';
import type { UserDataPool } from '../standard/user-data.js';

// #34 The plan of the signed-in user. POST, because reading it plans again with what the apps say now.
export function registerPlanRoutes(
  app: express.Express,
  pool: UserDataPool,
  userOf: (req: express.Request) => string,
  service: AiService | undefined,
) {
  app.post('/api/plan', async (req, res) => {
    res.json(await makePlan({ pool, service, userId: userOf(req) }));
  });

  app.post('/api/plan/answer', async (req, res) => {
    const userId = userOf(req);
    const answer = planAnswerSchema.parse(req.body);
    res.json({ changed: await answerBlocks(pool, userId, answer) });
  });
}
