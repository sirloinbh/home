import type express from 'express';

import type { AiService } from '../ai-service.js';
import { scheduleRangeSchema } from '../contract.js';
import { readSchedule } from '../schedule.js';
import type { UserDataPool } from '../standard/user-data.js';

// #31 The plans of every app of the signed-in user.
export function registerScheduleRoutes(
  app: express.Express,
  pool: UserDataPool,
  userOf: (req: express.Request) => string,
  service: AiService | undefined,
) {
  app.get('/api/schedule', async (req, res) => {
    const userId = userOf(req);
    const range = scheduleRangeSchema.parse(req.query);
    res.json(await readSchedule({ pool, service, userId, range }));
  });
}
