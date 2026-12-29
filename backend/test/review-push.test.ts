import assert from 'node:assert/strict';
import test from 'node:test';

import * as webpush from 'web-push';

import {
  createPush,
  createReviewReader,
  DEFAULT_REVIEW_PUSH_CRON,
  type Review,
  reviewMessage,
  reviewNotifier,
  reviewPushQueue,
  runReviewPush,
} from '../src/review-push.js';
import { HttpError } from '../src/standard/http.js';
import { NonRetryable } from '../src/standard/jobs.js';
import type { PushDb, SendResult } from '../src/standard/web-push.js';

const NOW = new Date('2026-12-06T12:00:00.000Z');
const review: Review = {
  weekStart: '2026-11-30',
  weekEnd: '2026-12-06',
  body: '**Good week.** Three workouts and six routine days.\n\n- Sleep a bit more\n- Review the budget',
  createdAt: '2026-12-06T11:00:00.000Z',
};

/** review_pushes over memory. */
function memoryDb() {
  const pushed = new Set<string>();
  return {
    pushed,
    query: async <R>(text: string, values: unknown[] = []) => {
      if (/select 1 from review_pushes/i.test(text))
        return { rows: (pushed.has(values[0] as string) ? [{}] : []) as R[] };
      if (/insert into review_pushes/i.test(text)) {
        pushed.add(values[0] as string);
        return { rows: [] as R[] };
      }
      throw new Error(`unexpected query: ${text}`);
    },
  };
}

const result = (part: Partial<SendResult>): SendResult => ({
  sent: 0,
  removed: 0,
  failed: 0,
  ...part,
});

const logs: Record<string, unknown>[] = [];
const log = (line: Record<string, unknown>) => void logs.push(line);

test('a recent review that was not pushed is pushed once and marked', async () => {
  const db = memoryDb();
  const sent: Review[] = [];
  const notify = async (r: Review) => (sent.push(r), result({ sent: 1 }));
  const reader = { latest: async () => review };
  assert.deepEqual(await runReviewPush(db, reader, notify, log, () => NOW), {
    pushed: true,
    weekStart: '2026-11-30',
  });
  assert.deepEqual(await runReviewPush(db, reader, notify, log, () => NOW), {
    pushed: false,
    reason: 'already pushed',
  });
  assert.equal(sent.length, 1);
});

test('no review, an old review, and a missing push channel push nothing', async () => {
  const db = memoryDb();
  const notify = async () => assert.fail('nothing should be sent');
  assert.deepEqual(await runReviewPush(db, { latest: async () => null }, notify, log, () => NOW), {
    pushed: false,
    reason: 'no review',
  });
  const old = { ...review, createdAt: '2026-12-01T11:00:00.000Z' };
  assert.deepEqual(await runReviewPush(db, { latest: async () => old }, notify, log, () => NOW), {
    pushed: false,
    reason: 'too old',
  });
  assert.deepEqual(await runReviewPush(db, undefined, undefined, log, () => NOW), {
    pushed: false,
    reason: 'no push channel',
  });
  assert.equal(db.pushed.size, 0);
});

test('a review whose createdAt is not a date is not pushed', async () => {
  const db = memoryDb();
  const notify = async () => assert.fail('nothing should be sent');
  const broken = { ...review, createdAt: 'last Sunday' };
  assert.deepEqual(
    await runReviewPush(db, { latest: async () => broken }, notify, log, () => NOW),
    {
      pushed: false,
      reason: 'too old',
    },
  );
  assert.equal(db.pushed.size, 0);
});

test('a push that failed on every device is not marked, so the next run tries again', async () => {
  const db = memoryDb();
  let delivered = false;
  const reader = { latest: async () => review };
  const notify = async () => result(delivered ? { sent: 1, failed: 1 } : { failed: 1 });
  await assert.rejects(
    runReviewPush(db, reader, notify, log, () => NOW),
    /not delivered/,
  );
  assert.equal(db.pushed.size, 0);
  delivered = true;
  assert.equal((await runReviewPush(db, reader, notify, log, () => NOW)).pushed, true);
  assert.equal(db.pushed.size, 1);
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

test('with no device to send to the run ends quietly and the week is not marked', async () => {
  const reader = { latest: async () => review };
  for (const answer of [result({}), result({ removed: 2 })]) {
    const db = memoryDb();
    const lines: Record<string, unknown>[] = [];
    assert.deepEqual(
      await runReviewPush(
        db,
        reader,
        async () => answer,
        (line) => void lines.push(line),
        () => NOW,
      ),
      { pushed: false, reason: 'no device' },
    );
    assert.equal(db.pushed.size, 0);
    assert.deepEqual(
      lines.map((line) => line['level']),
      ['info'],
    );
  }
});

test('the notifier counts devices that got it, are gone, or failed', async () => {
  const notifierFor = (endpoints: string[], statusCode?: number) => {
    const db: PushDb = {
      connect: async () => ({
        query: async (text) => ({
          rows: /^SELECT endpoint/.test(text)
            ? endpoints.map((endpoint) => ({ endpoint, p256dh: 'p', auth: 'a' }))
            : [],
        }),
        release: () => undefined,
      }),
    };
    return reviewNotifier(db, 'owner-1', async () => {
      if (statusCode) throw Object.assign(new Error('refused'), { statusCode });
    });
  };
  assert.deepEqual(await notifierFor([])(review), result({}));
  assert.deepEqual(await notifierFor(['https://a'])(review), result({ sent: 1 }));
  assert.deepEqual(await notifierFor(['https://a'], 410)(review), result({ removed: 1 }));
  assert.deepEqual(await notifierFor(['https://a'], 500)(review), result({ failed: 1 }));
});

test('the message is plain text and is cut for the notification', () => {
  const message = reviewMessage(review);
  assert.equal(message.title, 'Your weekly review is ready');
  assert.equal(
    message.body,
    'Good week. Three workouts and six routine days. Sleep a bit more Review the budget',
  );
  assert.equal(message.url, '/');
  const long = reviewMessage({ ...review, body: 'word '.repeat(100) });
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
  const queue = reviewPushQueue(memoryDb(), refuse(401), async () => result({ sent: 1 }), log);
  assert.equal(queue.name, 'review-push');
  assert.equal(queue.schedule, DEFAULT_REVIEW_PUSH_CRON);
  await assert.rejects(
    queue.handler({}, { id: '1', queue: 'review-push', attempt: 1, requestId: null }),
    NonRetryable,
  );
  // A 5xx is retried: it stays an ordinary error.
  const retryable = reviewPushQueue(memoryDb(), refuse(503), async () => result({ sent: 1 }), log);
  await assert.rejects(
    retryable.handler({}, { id: '1', queue: 'review-push', attempt: 1, requestId: null }),
    (error) => error instanceof HttpError && !(error instanceof NonRetryable),
  );
});
