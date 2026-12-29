import * as webpush from 'web-push';
import { z } from 'zod';

import { HttpError } from './standard/http.js';
import { type JobLog, type JobQueue, logJob, NonRetryable } from './standard/jobs.js';
import {
  createSender,
  type PushDb,
  type PushMessage,
  type SendPush,
  type SendResult,
  sendToUser,
  type VapidConfig,
  vapidFromEnv,
} from './standard/web-push.js';

// #8 Push the weekly review (project-standards#1316). shared-ai writes one review per week (Sunday 20:00 Asia/Seoul);
// this job asks shared-ai for the latest one with the app's service token (`POST /api/service/weekly-review`) and
// pushes it once to every subscribed device. A review counts as pushed only when at least one device received it, so the
// next run tries again for reviews written in the last 3 days. No subscribed device is normal (notifications are
// opt-in per device) and ends the run quietly (#47); only a failed send is an error.

export type Review = { weekStart: string; weekEnd: string; body: string; createdAt: string };
export type ReviewReader = { latest(): Promise<Review | null> };

/** The push for a review: how many devices received it, were gone, or failed. */
export type NotifyReview = (review: Review) => Promise<SendResult>;

/** Every 30 minutes: cheap (one request), and a review written late or a retry is caught within the hour. */
export const DEFAULT_REVIEW_PUSH_CRON = '*/30 * * * *';
/** A review older than this is not pushed (a new subscription should not announce last week's review). */
const MAX_REVIEW_AGE_MS = 3 * 24 * 60 * 60 * 1000;

const TIMEOUT_MS = 15_000;
const answer = z.object({
  review: z
    .object({ weekStart: z.string(), weekEnd: z.string(), body: z.string(), createdAt: z.string() })
    .nullable(),
});

/** shared-ai's service API with this app's token; the token goes only in the Authorization header. */
export function createReviewReader(options: {
  url: string;
  token: string;
  fetchImpl?: typeof fetch;
}): ReviewReader {
  const fetchImpl = options.fetchImpl ?? fetch;
  return {
    async latest() {
      const response = await fetchImpl(
        `${options.url.replace(/\/+$/, '')}/api/service/weekly-review`,
        {
          method: 'POST',
          headers: { 'content-type': 'application/json', authorization: `Bearer ${options.token}` },
          body: '{}',
          signal: AbortSignal.timeout(TIMEOUT_MS),
        },
      );
      if (!response.ok)
        throw new HttpError(
          response.status,
          `shared-ai answered ${response.status} for the weekly review`,
        );
      return answer.parse(await response.json()).review;
    },
  };
}

type Db = { query<R>(text: string, values?: unknown[]): Promise<{ rows: R[] }> };

/** Plain text of the first lines of the review, for the notification body. */
export function reviewMessage(review: Review): PushMessage {
  const text = review.body
    .replace(/[*_`#>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    title: 'Your weekly review is ready',
    body: text.length > 120 ? `${text.slice(0, 119)}…` : text,
    url: '/',
    tag: 'weekly-review',
  };
}

export function reviewNotifier(
  db: PushDb,
  ownerUserId: string,
  send: SendPush,
  log?: (message: string) => void,
): NotifyReview {
  return (review) => sendToUser(db, ownerUserId, send, reviewMessage(review), { log });
}

/**
 * `undefined` while the VAPID keys are not set (a user step): then nothing is pushed or marked. A malformed value also
 * turns push off, with one error line that names the setting but not its value: an optional feature must not stop the
 * API from starting (#48).
 */
export function createPush(
  env: Record<string, string | undefined> = process.env,
  log: JobLog = logJob,
): { vapid: VapidConfig; send: SendPush } | undefined {
  const vapid = vapidFromEnv(env);
  if (!vapid) return undefined;
  try {
    return { vapid, send: createSender(vapid, webpush) };
  } catch (error) {
    // web-push repeats a bad subject (an email address) in its message.
    const message = Object.values(vapid).reduce(
      (text, value) => text.replaceAll(value, '[hidden]'),
      error instanceof Error ? error.message : 'unknown error',
    );
    log({ level: 'error', event: 'push_setup_failed', message });
    return undefined;
  }
}

/** The push failure lines go to the same structured log as the jobs. */
export const pushLog = (message: string) =>
  logJob({ level: 'error', event: 'push_failed', message });

export type ReviewPushResult =
  | { pushed: true; weekStart: string }
  | {
      pushed: false;
      reason: 'no review' | 'too old' | 'already pushed' | 'no push channel' | 'no device';
    };

/** One run: pushes the latest review if it is recent and not pushed yet. Safe to run twice (the marker is the week). */
export async function runReviewPush(
  db: Db,
  reader: ReviewReader | undefined,
  notify: NotifyReview | undefined,
  log: JobLog,
  now: () => Date = () => new Date(),
): Promise<ReviewPushResult> {
  if (!reader || !notify) {
    log({ event: 'review_push_skipped', reason: 'no push channel' });
    return { pushed: false, reason: 'no push channel' };
  }
  const review = await reader.latest();
  if (!review) return { pushed: false, reason: 'no review' };
  // An unreadable date gives NaN, which would pass an age comparison: treat it as too old.
  const age = now().getTime() - Date.parse(review.createdAt);
  if (!(age <= MAX_REVIEW_AGE_MS)) return { pushed: false, reason: 'too old' };
  const done = await db.query('SELECT 1 FROM review_pushes WHERE week_start = $1', [
    review.weekStart,
  ]);
  if (done.rows.length > 0) return { pushed: false, reason: 'already pushed' };
  const { sent, failed } = await notify(review);
  if (sent === 0 && failed > 0) {
    log({ level: 'error', event: 'review_push_failed', weekStart: review.weekStart });
    // A failed push throws so the job retries with backoff; the next cron run tries again too.
    throw new Error('The weekly review push was not delivered');
  }
  if (sent === 0) {
    // Not marked: a device that subscribes in the next days still gets this review.
    log({ level: 'info', event: 'review_push_skipped', reason: 'no device' });
    return { pushed: false, reason: 'no device' };
  }
  await db.query(
    'INSERT INTO review_pushes (week_start) VALUES ($1) ON CONFLICT (week_start) DO NOTHING',
    [review.weekStart],
  );
  return { pushed: true, weekStart: review.weekStart };
}

export function reviewPushQueue(
  db: Db,
  reader: ReviewReader | undefined,
  notify: NotifyReview | undefined,
  log: JobLog,
  options: { cron?: string } = {},
): JobQueue {
  return {
    name: 'review-push',
    policy: 'singleton',
    schedule: options.cron || DEFAULT_REVIEW_PUSH_CRON,
    expireInSeconds: 120,
    handler: async () => {
      try {
        return await runReviewPush(db, reader, notify, log);
      } catch (error) {
        // A 4xx from shared-ai (a wrong token, the route not deployed yet) cannot be fixed by retrying.
        if (error instanceof HttpError && error.status >= 400 && error.status < 500)
          throw new NonRetryable(error.message);
        throw error;
      }
    },
  };
}
