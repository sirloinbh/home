import type express from 'express';

import { insightQuerySchema, reportQuerySchema } from '../contract.js';
import { latestInsights, listInsights, listReports } from '../reports.js';
import type { UserDataPool } from '../standard/user-data.js';

// #36 The reports and the insights of the signed-in user. The jobs write them (reports.ts).
export function registerReportRoutes(
  app: express.Express,
  pool: UserDataPool,
  userOf: (req: express.Request) => string,
) {
  app.get('/api/reports', async (req, res) => {
    const { period } = reportQuerySchema.parse(req.query);
    res.json(await listReports(pool, userOf(req), period));
  });

  app.get('/api/insights', async (req, res) => {
    const { app: name } = insightQuerySchema.parse(req.query);
    res.json(await listInsights(pool, userOf(req), name));
  });

  app.get('/api/insights/latest', async (req, res) => {
    res.json(await latestInsights(pool, userOf(req)));
  });
}
