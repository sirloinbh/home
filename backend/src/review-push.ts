import * as webpush from 'web-push';
import { z } from 'zod';

import type { Notification } from './notifier.js';
import { HttpError } from './standard/http.js';
import { type JobLog, type JobQueue, logJob, NonRetryable } from './standard/jobs.js';
import {
  createSender,
  type SendPush,
  type VapidConfig,
  vapidFromEnv,
} from './standard/web-push.js';

// #8 Push the weekly review (project-standards#1316). shared-ai writes one review per week (Sunday 20:00 Asia/Seoul);
// this job asks shared-ai for the latest one with the app's service token (`POST /api/service/weekly-review`) and hands
// it to the notifier (#37), which sends it once per channel. While no channel has sent it (no subscribed device, a
// failed send, the kind turned off) the next run asks again, for reviews written in the last 3 days.

export type Review = { weekStart: string; weekEnd: string; body: string; createdAt: string };
export type ReviewReader = { latest(): Promise<Review | null> };

/** Hands a review to the notifier: the channels it was queued on, empty when each one sent it or none is on. */
export type NotifyReview = (notification: Notification) => Promise<readonly string[]>;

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

/** The review as a notification: the first lines as plain text. */
export function reviewNotification(review: Review): Notification {
  const text = review.body
    .replace(/[*_`#>]/g, '')
    .replace(/^\s*[-•]\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  return {
    kind: 'report',
    ref: 'weekly-review',
    slot: review.weekStart,
    title: 'Your weekly review is ready',
    body: text.length > 120 ? `${text.slice(0, 119)}…` : text,
    url: '/',
  };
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
  | { queued: true; weekStart: string }
  | {
      queued: false;
      reason: 'no review' | 'too old' | 'already pushed' | 'no push channel' | 'nothing to send';
    };

/** One run: queues the latest review if it is recent. Safe to run twice (the notifier sends one week once). */
export async function runReviewPush(
  db: Db,
  reader: ReviewReader | undefined,
  notify: NotifyReview | undefined,
  log: JobLog,
  now: () => Date = () => new Date(),
): Promise<ReviewPushResult> {
  if (!reader || !notify) {
    log({ event: 'review_push_skipped', reason: 'no push channel' });
    return { queued: false, reason: 'no push channel' };
  }
  const review = await reader.latest();
  if (!review) return { queued: false, reason: 'no review' };
  // An unreadable date gives NaN, which would pass an age comparison: treat it as too old.
  const age = now().getTime() - Date.parse(review.createdAt);
  if (!(age <= MAX_REVIEW_AGE_MS)) return { queued: false, reason: 'too old' };
  // Weeks pushed before the notifier are marked here; newer ones are in notification_log.
  const done = await db.query('SELECT 1 FROM review_pushes WHERE week_start = $1', [
    review.weekStart,
  ]);
  if (done.rows.length > 0) return { queued: false, reason: 'already pushed' };
  const channels = await notify(reviewNotification(review));
  if (channels.length === 0) return { queued: false, reason: 'nothing to send' };
  return { queued: true, weekStart: review.weekStart };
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
