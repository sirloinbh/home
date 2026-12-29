import type express from 'express';

import { notificationKinds, notificationSettingInputSchema } from '../contract.js';
import { readSettings, saveSetting } from '../notification-settings.js';
import type { UserDataPool } from '../standard/user-data.js';
import { HttpError } from './shared.js';

// #37 The signed-in user's settings per notification kind.
export function registerNotificationRoutes(
  app: express.Express,
  pool: UserDataPool,
  userOf: (req: express.Request) => string,
) {
  app.get('/api/notification-settings', async (req, res) => {
    res.json(await readSettings(pool, userOf(req)));
  });

  app.put('/api/notification-settings/:kind', async (req, res) => {
    const kind = notificationKinds.find((name) => name === req.params.kind);
    if (!kind) throw new HttpError(404, 'Unknown notification kind');
    const input = notificationSettingInputSchema.parse(req.body);
    res.json(await saveSetting(pool, userOf(req), kind, input));
  });
}
