import assert from 'node:assert/strict';
import test from 'node:test';

import * as webpush from 'web-push';

import type { Notification } from '../src/notifier.js';
import {
  createPush,
  createReviewReader,
  DEFAULT_REVIEW_PUSH_CRON,
  type Review,
  reviewNotification,
  reviewPushQueue,
  runReviewPush,
} from '../src/review-push.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const review: Review = {
  weekStart: '2026-11-30',
  weekEnd: '2026-12-06',
  body: '**Good week.** Three workouts and six routine days.\n\n- Sleep a bit more\n- Review the budget',
  createdAt: '2026-12-06T11:00:00.000Z',
};

/** review_pushes over memory: the weeks pushed before the notifier. */
const memoryDb = (...pushed: string[]) => ({
  query: async <R>(text: string, values: unknown[] = []) => {
    assert.match(text, /select 1 from review_pushes/i);
    return { rows: (pushed.includes(values[0] as string) ? [{}] : []) as R[] };
  },
});

const logs: Record<string, unknown>[] = [];
const log = (line: Record<string, unknown>) => void logs.push(line);

test('a recent review goes to the notifier, with the week as its slot', async () => {
  const asked: Notification[] = [];
  const reader = { latest: async () => review };
  const run = (db: ReturnType<typeof memoryDb>, channels: string[]) =>
    runReviewPush(
      db,
      reader,
      async (notification) => (asked.push(notification), channels),
      log,
      () => NOW,
    );
  assert.deepEqual(await run(memoryDb(), ['web-push']), { queued: true, weekStart: '2026-11-30' });
  assert.deepEqual(asked, [reviewNotification(review)]);
  // The notifier queued nothing: every channel has sent it, or none is on.
  assert.deepEqual(await run(memoryDb(), []), { queued: false, reason: 'nothing to send' });
  assert.equal(asked.length, 2);
  assert.deepEqual(await run(memoryDb('2026-11-30'), ['web-push']), {
    queued: false,
    reason: 'already pushed',
  });
  assert.equal(asked.length, 2);
});

test('no review, an old review, and a missing push channel push nothing', async () => {
  const db = memoryDb();
  const notify = async () => assert.fail('nothing should be sent');
  assert.deepEqual(await runReviewPush(db, { latest: async () => null }, notify, log, () => NOW), {
    queued: false,
    reason: 'no review',
  });
  const old = { ...review, createdAt: '2026-12-01T11:00:00.000Z' };
  assert.deepEqual(await runReviewPush(db, { latest: async () => old }, notify, log, () => NOW), {
    queued: false,
    reason: 'too old',
  });
  assert.deepEqual(await runReviewPush(db, undefined, undefined, log, () => NOW), {
    queued: false,
    reason: 'no push channel',
  });
});

test('a review whose createdAt is not a date is not pushed', async () => {
  const db = memoryDb();
  const notify = async () => assert.fail('nothing should be sent');
  const broken = { ...review, createdAt: 'last Sunday' };
  assert.deepEqual(
    await runReviewPush(db, { latest: async () => broken }, notify, log, () => NOW),
    {
      queued: false,
      reason: 'too old',
    },
  );
});

test('malformed VAPID settings turn push off with one line that holds no value', () => {
  const keys = webpush.generateVAPIDKeys();
  const good = {
    VAPID_PUBLIC_KEY: keys.publicKey,
    VAPID_PRIVATE_KEY: keys.privateKey,
    VAPID_SUBJECT: 'mailto:me@example.com',
  };
  const lines: Record<string, unknown>[] = [];
  const collect = (line: Record<string, unknown>) => void lines.push(line);
  assert.equal(createPush(good, collect)?.vapid.publicKey, keys.publicKey);
  assert.equal(createPush({ ...good, VAPID_SUBJECT: undefined }, collect), undefined);
  assert.equal(lines.length, 0);
  for (const bad of [
    { VAPID_SUBJECT: 'me@example.com' },
    { VAPID_PUBLIC_KEY: keys.publicKey.slice(0, 40) },
    { VAPID_PRIVATE_KEY: keys.privateKey.slice(0, 20) },
  ]) {
    lines.length = 0;
    assert.equal(createPush({ ...good, ...bad }, collect), undefined);
    assert.equal(lines.length, 1);
    assert.equal(lines[0]?.['level'], 'error');
    assert.equal(lines[0]?.['event'], 'push_setup_failed');
    assert.match(String(lines[0]?.['message']), /vapid/i);
    for (const value of Object.values({ ...good, ...bad }))
      assert.equal(String(lines[0]?.['message']).includes(value), false);
  }
});

test('the message is plain text and is cut for the notification', () => {
  const message = reviewNotification(review);
  assert.equal(message.title, 'Your weekly review is ready');
  assert.equal(
    message.body,
    'Good week. Three workouts and six routine days. Sleep a bit more Review the budget',
  );
  assert.equal(message.url, '/');
  const long = reviewNotification({ ...review, body: 'word '.repeat(100) });
  assert.ok(long.body.length <= 120 && long.body.endsWith('…'));
});

test('the reader sends the token only in the header and reads { review }', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const fetchImpl = (async (url: string, init: RequestInit) => {
    calls.push({ url, init });
    return new Response(JSON.stringify({ review }), { status: 200 });
  }) as unknown as typeof fetch;
  const reader = createReviewReader({
    url: 'http://shared-ai-api:3111/',
    token: 'secret-token',
    fetchImpl,
  });
  assert.deepEqual(await reader.latest(), review);
  assert.equal(calls[0]?.url, 'http://shared-ai-api:3111/api/service/weekly-review');
  assert.deepEqual(calls[0]?.init.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer secret-token',
  });
  assert.equal(String(calls[0]?.init.body).includes('secret-token'), false);
  const none = createReviewReader({
    url: 'http://x',
    token: 't',
    fetchImpl: (async () =>
      new Response(JSON.stringify({ review: null }), { status: 200 })) as unknown as typeof fetch,
  });
  assert.equal(await none.latest(), null);
});

test('a refusal from shared-ai is an HttpError, and a 4xx ends the job without retries', async () => {
  const refuse = (status: number) =>
    createReviewReader({
      url: 'http://x',
      token: 't',
      fetchImpl: (async () => new Response('{}', { status })) as unknown as typeof fetch,
    });
  await assert.rejects(
    refuse(401).latest(),
    (error) => error instanceof HttpError && error.status === 401,
  );
  const queue = reviewPushQueue(memoryDb(), refuse(401), async () => [], log);
  assert.equal(queue.name, 'review-push');
  assert.equal(queue.schedule, DEFAULT_REVIEW_PUSH_CRON);
  await assert.rejects(
    queue.handler({}, { id: '1', queue: 'review-push', attempt: 1, requestId: null }),
    NonRetryable,
  );
  // A 5xx is retried: it stays an ordinary error.
  const retryable = reviewPushQueue(memoryDb(), refuse(503), async () => [], log);
  await assert.rejects(
    retryable.handler({}, { id: '1', queue: 'review-push', attempt: 1, requestId: null }),
    (error) => error instanceof HttpError && !(error instanceof NonRetryable),
  );
});
