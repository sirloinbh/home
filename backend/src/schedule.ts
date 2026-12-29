import { z } from 'zod/v4';

import type { AiService } from './ai-service.js';
import {
  type Schedule,
  type ScheduleApp,
  scheduleApps,
  type ScheduleItem,
  scheduleItemSchema,
  type ScheduleRange,
} from './contract.js';
import { HttpError } from './standard/http.js';
import { type JobLog, logJob } from './standard/jobs.js';
import { type UserDataPool, withUser } from './standard/user-data.js';

// #31 The plans of every app for some days. Each app's read-only `schedule_items` tool is called through shared-ai; its
// last answer is kept in app_items_cache and shown when the app does not answer.

/** An app sends at most this many items; a full answer may be cut, so the days are asked for in two halves. */
const MAX_ITEMS = 200;
const DAY_MS = 86_400_000;

const answerSchema = z.object({
  result: z.object({ items: z.array(scheduleItemSchema).max(MAX_ITEMS) }),
});

/** The Seoul date of an item. */
export const dayOf = (item: Pick<ScheduleItem, 'start'>) => item.start.slice(0, 10);

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

async function askApp(
  service: AiService,
  userId: string,
  app: ScheduleApp,
  range: ScheduleRange,
): Promise<ScheduleItem[]> {
  const answer = await service(`tools/${app.replaceAll('-', '_')}__schedule_items`, {
    input: range,
    actingUser: userId,
  });
  const { items } = answerSchema.parse(answer).result;
  const days = (Date.parse(range.to) - Date.parse(range.from)) / DAY_MS;
  if (items.length < MAX_ITEMS || days === 0) return items;
  const middle = addDays(range.from, Math.floor(days / 2));
  const first = await askApp(service, userId, app, { from: range.from, to: middle });
  const second = await askApp(service, userId, app, { from: addDays(middle, 1), to: range.to });
  return [...first, ...second];
}

/** Keeps the answer, and drops the ones that end before it starts or that it covers. */
const remember = (
  pool: UserDataPool,
  userId: string,
  app: ScheduleApp,
  { from, to }: ScheduleRange,
  items: ScheduleItem[],
) =>
  withUser(pool, userId, async (db) => {
    const { rows } = await db.query(
      `INSERT INTO app_items_cache (user_id, app, window_from, window_to, items)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, app, window_from, window_to)
         DO UPDATE SET items = EXCLUDED.items, fetched_at = now()
       RETURNING id, fetched_at`,
      [userId, app, from, to, JSON.stringify(items)],
    );
    await db.query(
      `DELETE FROM app_items_cache
       WHERE user_id = $1 AND app = $2 AND id <> $3
         AND (window_to < (now() AT TIME ZONE 'Asia/Seoul')::date OR (window_from >= $4 AND window_to <= $5))`,
      [userId, app, rows[0]?.['id'], from, to],
    );
    return rows[0]?.['fetched_at'] as Date;
  });

/** The earlier answer that covers the most of these days, the newest of them. */
async function recall(
  pool: UserDataPool,
  userId: string,
  app: ScheduleApp,
  { from, to }: ScheduleRange,
) {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(
      `SELECT items, fetched_at FROM app_items_cache
       WHERE user_id = $1 AND app = $2 AND window_from <= $4 AND window_to >= $3
       ORDER BY least(window_to, $4::date) - greatest(window_from, $3::date) DESC, fetched_at DESC
       LIMIT 1`,
      [userId, app, from, to],
    ),
  );
  const row = rows[0];
  return row && { items: row['items'] as ScheduleItem[], fetchedAt: row['fetched_at'] as Date };
}

/** By day; within a day the ones without a time first. */
const inOrder = (a: { app: string; start: string }, b: { app: string; start: string }) =>
  a.start.localeCompare(b.start) || a.app.localeCompare(b.app);

export async function readSchedule(options: {
  pool: UserDataPool;
  /** `undefined`: AI_SERVICE_TOKEN is not set. */
  service: AiService | undefined;
  userId: string;
  range: ScheduleRange;
  log?: JobLog;
}): Promise<Schedule> {
  const { pool, service, userId, range, log = logJob } = options;
  if (!service) return { connected: false, items: [], apps: [] };

  const readApp = async (app: ScheduleApp) => {
    try {
      const items = await askApp(service, userId, app, range);
      return {
        app,
        status: 'fresh' as const,
        items,
        fetchedAt: await remember(pool, userId, app, range, items),
      };
    } catch (error) {
      const unknown = error instanceof HttpError && error.status === 404;
      const message = error instanceof Error ? error.message.slice(0, 200) : 'unknown error';
      log({ level: 'warn', event: 'schedule_read_failed', app, message });
      const last = await recall(pool, userId, app, range);
      if (last) return { app, status: 'cached' as const, ...last };
      const status = unknown ? ('not_connected' as const) : ('unavailable' as const);
      return { app, status, items: [], fetchedAt: null };
    }
  };

  const answers = await Promise.all(scheduleApps.map(readApp));
  return {
    connected: true,
    items: answers
      .flatMap(({ app, items }) => items.map((item) => ({ ...item, app })))
      .filter((item) => dayOf(item) >= range.from && dayOf(item) <= range.to)
      .sort(inOrder),
    apps: answers.map(({ app, status, fetchedAt }) => ({
      app,
      status,
      fetchedAt: fetchedAt?.toISOString() ?? null,
    })),
  };
}
