import { z } from 'zod';

import type { AiService } from './ai-service.js';
import {
  type Insight,
  type Report,
  type ReportData,
  type ReportPeriod,
  reportPeriods,
} from './contract.js';
import type { Notification } from './notifier.js';
import { BLOCK_COLUMNS, toBlock } from './plan.js';
import { addDays } from './planner.js';
import { missingApps, reportData, type ReportDays, reportDays } from './report-data.js';
import { readSchedule } from './schedule.js';
import { HttpError } from './standard/http.js';
import { type JobLog, type JobQueue, logJob, NonRetryable } from './standard/jobs.js';
import { type UserDataPool, withUser } from './standard/user-data.js';

// #36 The reports (project-standards docs/personal-assistant.md, section 6). Three jobs store the figures of the day,
// the week and the month; a fourth adds the texts that shared-ai writes, which can come later than the figures. Every
// write is an upsert on its period, so a job that runs twice stores nothing new. Every query names the user.

/** The apps with a daily line (`today_summary`). One that shared-ai does not know is left out. */
const headlineApps = [
  'cert-manager',
  'dev-career-portfolio',
  'health-log',
  'job-hunt',
  'life-journal',
  'mock-trading',
  'money-ledger',
  'news-digest',
  'plan-routine',
  'study-log',
  'workout-memo',
];
const headlineSchema = z.object({
  result: z.object({ headline: z.string().min(1).max(80), empty: z.boolean() }),
});

async function readHeadlines(
  service: AiService,
  userId: string,
  log: JobLog,
): Promise<ReportData['headlines']> {
  const lines = await Promise.all(
    headlineApps.map(async (app) => {
      try {
        const path = `tools/${app.replaceAll('-', '_')}__today_summary`;
        const answer = await service(path, { input: {}, actingUser: userId });
        const { headline, empty } = headlineSchema.parse(answer).result;
        return empty ? [] : [{ app, headline }];
      } catch (error) {
        const message = error instanceof Error ? error.message.slice(0, 200) : 'unknown error';
        if (!(error instanceof HttpError && error.status === 404))
          log({ level: 'warn', event: 'headline_read_failed', app, message });
        return [];
      }
    }),
  );
  return lines.flat();
}

type Options = {
  pool: UserDataPool;
  service: AiService;
  userId: string;
  now: Date;
  log: JobLog;
};

async function storedData(
  pool: UserDataPool,
  userId: string,
  period: ReportPeriod,
  start: string,
): Promise<ReportData | undefined> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query('SELECT data FROM reports WHERE user_id = $1 AND period = $2 AND start_date = $3', [
      userId,
      period,
      start,
    ]),
  );
  return rows[0]?.['data'] as ReportData | undefined;
}

/** Writes the report of the period, once. `lastTry`: also when an app did not answer; the report then names it. */
async function writeReport(
  { pool, service, userId, now, log }: Options,
  period: ReportPeriod,
  lastTry: boolean,
): Promise<{ days: ReportDays; data: ReportData; written: boolean }> {
  const days = reportDays(period, now);
  const stored = await storedData(pool, userId, period, days.start);
  if (stored) return { days, data: stored, written: false };
  const range = { from: days.past.from, to: (days.ahead ?? days.past).to };
  const [schedule, headlines] = await Promise.all([
    readSchedule({ pool, service, userId, range, log }),
    period === 'day' ? readHeadlines(service, userId, log) : [],
  ]);
  if (!lastTry && missingApps(schedule).length > 0)
    throw new Error('An app did not answer, so the report waits');
  const data = await withUser(pool, userId, async (db) => {
    const { rows } = await db.query(
      `SELECT ${BLOCK_COLUMNS} FROM planned_blocks WHERE user_id = $1
         AND (starts_at AT TIME ZONE 'Asia/Seoul')::date BETWEEN $2 AND $3`,
      [userId, range.from, range.to],
    );
    const blocks = rows.map(toBlock);
    const built = reportData({ period, days, schedule, blocks, headlines, now });
    await db.query(
      `INSERT INTO reports (user_id, period, start_date, end_date, data) VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, period, start_date) DO NOTHING`,
      [userId, period, days.start, days.end, JSON.stringify(built)],
    );
    return built;
  });
  return { days, data, written: true };
}

const reviewText = { body: z.string().min(1) };
const reviewSchema = z.object({
  review: z
    .union([
      z.object({ end: z.iso.date(), ...reviewText }),
      z
        .object({ weekEnd: z.iso.date(), ...reviewText })
        .transform(({ weekEnd, body }) => ({ end: weekEnd, body })),
    ])
    .nullable(),
});

/** Adds the text of Claude to the reports that have none yet. Returns how many got one. */
async function addSummaries({ pool, service, userId }: Options): Promise<number> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query('SELECT DISTINCT period FROM reports WHERE user_id = $1 AND summary IS NULL', [
      userId,
    ]),
  );
  let added = 0;
  for (const period of reportPeriods.filter((name) => rows.some((row) => row['period'] === name))) {
    const { review } = reviewSchema.parse(
      await service('review', { period, actingUser: 'system' }),
    );
    if (!review) continue;
    // The report of a day looks back on the day before, which is the day of the review.
    const end = period === 'day' ? addDays(review.end, 1) : review.end;
    const updated = await withUser(pool, userId, (db) =>
      db.query(
        `UPDATE reports SET summary = $4
         WHERE user_id = $1 AND period = $2 AND end_date = $3 AND summary IS NULL RETURNING id`,
        [userId, period, end, review.body],
      ),
    );
    added += updated.rows.length;
  }
  return added;
}

const insightsSchema = z.object({
  insights: z.array(
    z.object({
      job: z.string().min(1),
      app: z.string().min(1),
      period: z.enum(reportPeriods),
      start: z.iso.date(),
      end: z.iso.date(),
      title: z.string().min(1),
      body: z.string().min(1),
      createdAt: z.iso.datetime(),
    }),
  ),
});
/** Before the first insight was written (sirloinbh/shared-ai#92). */
const FIRST_INSIGHT = '2026-12-01T00:00:00.000Z';

/** Stores the insights written since the newest stored one. Returns how many are new. */
async function addInsights({ pool, service, userId }: Options): Promise<number> {
  const newest = await withUser(pool, userId, (db) =>
    db.query('SELECT max(written_at) AS newest FROM app_insights WHERE user_id = $1', [userId]),
  );
  const since = (newest.rows[0]?.['newest'] as Date | null)?.toISOString() ?? FIRST_INSIGHT;
  const { insights } = insightsSchema.parse(
    await service('insights', { since, actingUser: 'system' }),
  );
  return withUser(pool, userId, async (db) => {
    let added = 0;
    for (const { job, app, period, start, end, title, body, createdAt } of insights) {
      const { rows } = await db.query(
        `INSERT INTO app_insights (user_id, job, app, period, start_date, end_date, title, body, written_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
         ON CONFLICT (user_id, job, start_date) DO NOTHING RETURNING id`,
        [userId, job, app, period, start, end, title, body, createdAt],
      );
      added += rows.length;
    }
    return added;
  });
}

async function addTexts(options: Options) {
  return { summaries: await addSummaries(options), insights: await addInsights(options) };
}

const text = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

/** The weekly review has its own notification (review-push), sent when its text is there. */
export function reportNotification(
  period: 'day' | 'month',
  { start }: ReportDays,
  { past, ahead }: ReportData,
): Notification {
  const planned = past.kinds.reduce((sum, kind) => sum + kind.planned, 0);
  const done = past.kinds.reduce((sum, kind) => sum + kind.done, 0);
  const figures = `${done} of ${text(planned, 'plan')} done`;
  const today = ahead && [
    text(ahead.plans.length, 'plan'),
    ...(ahead.conflicts.length > 0 ? [text(ahead.conflicts.length, 'conflict')] : []),
  ];
  return {
    kind: 'report',
    ref: `report-${period}`,
    slot: start,
    title: period === 'day' ? 'Your morning brief is ready' : 'Your monthly report is ready',
    body: today ? `Today: ${today.join(', ')}. Yesterday: ${figures}.` : `Last month: ${figures}.`,
    url: `/reports?view=${period}`,
  };
}

const CRON: Record<ReportPeriod, string> = {
  day: '0 7 * * *',
  week: '0 20 * * 0',
  month: '0 9 1 * *',
};
const RETRIES = 3;

export function reportQueues(options: {
  pool: UserDataPool;
  service: AiService | undefined;
  ownerUserId: string | undefined;
  notify: ((userId: string, notification: Notification) => Promise<unknown>) | undefined;
  now?: () => Date;
  log?: JobLog;
}): JobQueue[] {
  const { pool, service, ownerUserId, notify, now = () => new Date(), log = logJob } = options;
  /** The jobs write for the owner, with the service token; without either there is nothing to do. */
  const ready = (): Options | null => {
    if (service && ownerUserId) return { pool, service, userId: ownerUserId, now: now(), log };
    log({ event: 'report_skipped', reason: service ? 'no owner' : 'no service' });
    return null;
  };
  return [
    ...reportPeriods.map((period): JobQueue => ({
      name: `report-${period}`,
      policy: 'singleton',
      schedule: CRON[period],
      retryLimit: RETRIES,
      expireInSeconds: 180,
      handler: async (_input, { attempt }) => {
        const context = ready();
        if (!context) return { written: false };
        const { days, data, written } = await writeReport(context, period, attempt > RETRIES);
        // Also for a report stored before: the run that wrote it may have stopped here. The notifier sends it once.
        if (notify && period !== 'week')
          await notify(context.userId, reportNotification(period, days, data));
        return { written };
      },
    })),
    {
      name: 'report-texts',
      policy: 'singleton',
      schedule: '*/30 * * * *',
      expireInSeconds: 120,
      handler: async () => {
        const context = ready();
        if (!context) return { summaries: 0, insights: 0 };
        try {
          return await addTexts(context);
        } catch (error) {
          // A 4xx from shared-ai (a wrong token) cannot be fixed by retrying.
          if (error instanceof HttpError && error.status >= 400 && error.status < 500)
            throw new NonRetryable(error.message);
          throw error;
        }
      },
    },
  ];
}

/** The newest reports of a period; older ones stay in the table. */
const MAX_REPORTS = 31;

export async function listReports(
  pool: UserDataPool,
  userId: string,
  period: ReportPeriod,
): Promise<Report[]> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(
      `SELECT id, period, start_date AS start, end_date AS end, data, summary FROM reports
       WHERE user_id = $1 AND period = $2 ORDER BY start_date DESC LIMIT ${MAX_REPORTS}`,
      [userId, period],
    ),
  );
  return rows as Report[];
}

const INSIGHT_COLUMNS = 'id, app, period, start_date AS start, end_date AS end, title, body';
const MAX_INSIGHTS = 50;

export async function listInsights(
  pool: UserDataPool,
  userId: string,
  app: string | undefined,
): Promise<Insight[]> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(
      `SELECT ${INSIGHT_COLUMNS} FROM app_insights
       WHERE user_id = $1 AND ($2::text IS NULL OR app = $2)
       ORDER BY written_at DESC, id DESC LIMIT ${MAX_INSIGHTS}`,
      [userId, app ?? null],
    ),
  );
  return rows as Insight[];
}

/** The newest insight of each app. */
export async function latestInsights(pool: UserDataPool, userId: string): Promise<Insight[]> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(
      `SELECT DISTINCT ON (app) ${INSIGHT_COLUMNS} FROM app_insights
       WHERE user_id = $1 ORDER BY app, written_at DESC, id DESC`,
      [userId],
    ),
  );
  return rows as Insight[];
}
