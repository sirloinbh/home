import assert from 'node:assert/strict';
import test from 'node:test';

import type express from 'express';

import type { AiService } from '../src/ai-service.js';
import { createApp } from '../src/app.js';
import type { Insight, Report } from '../src/contract.js';
import type { Notification } from '../src/notifier.js';
import { operations } from '../src/openapi.js';
import { listInsights, listReports, reportQueues } from '../src/reports.js';
import { HttpError } from '../src/standard/http.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';
import { withApi } from './standard/api.js';
import { expectResponse } from './standard/response.js';

const seoul = (time: string) => new Date(`${time}:00+09:00`);
const plan = {
  id: 'a',
  kind: 'study',
  title: 'Chapter 3',
  start: '2099-01-01',
  minutes: 60,
  fixed: false,
  status: 'done',
  path: '/plans',
};
const insight = (app: string, start: string, createdAt: string) => ({
  job: `${app}-daily`,
  app,
  period: 'day',
  start,
  end: start,
  title: `Insight ${start}`,
  body: 'Text',
  model: 'claude',
  createdAt,
});
const reviews: Record<string, object> = {
  day: { period: 'day', start: '2099-01-01', end: '2099-01-01', body: 'About the day' },
  week: { weekStart: '2098-12-29', weekEnd: '2099-01-04', body: 'About the week' },
  month: { period: 'month', start: '2098-11-01', end: '2098-11-30', body: 'Another month' },
};

/** shared-ai: study-log answers (unless it is down), the other apps are unknown. */
function fakeService() {
  const state = { down: false, reviews: {} as Record<string, object>, insights: [] as object[] };
  const calls: { path: string; body: Record<string, unknown> }[] = [];
  const service: AiService = async (path, body) => {
    calls.push({ path, body: body as Record<string, unknown> });
    if (path === 'review')
      return { review: state.reviews[(body as { period: string }).period] ?? null };
    if (path === 'insights') return { insights: state.insights };
    if (!path.startsWith('tools/study_log__')) throw new HttpError(404, 'unknown');
    if (state.down) throw new HttpError(503, 'down');
    return path.endsWith('today_summary')
      ? { result: { headline: '2 reviews due', empty: false } }
      : { result: { items: [plan] } };
  };
  return { state, calls, service };
}
const run = (queues: ReturnType<typeof reportQueues>, name: string, attempt = 1) =>
  queues
    .find((queue) => queue.name === name)!
    .handler({}, { id: '1', queue: name, attempt, requestId: null });

test('the jobs run at the times of the design and need the service and the owner', async () => {
  const queues = reportQueues({
    pool: undefined as never,
    service: undefined,
    ownerUserId: 'owner',
    notify: undefined,
    log: () => {},
  });
  assert.deepEqual(
    queues.map(({ name, schedule }) => [name, schedule]),
    [
      ['report-day', '0 7 * * *'],
      ['report-week', '0 20 * * 0'],
      ['report-month', '0 9 1 * *'],
      ['report-texts', '*/30 * * * *'],
    ],
  );
  assert.deepEqual(await run(queues, 'report-day'), { written: false });
  assert.deepEqual(await run(queues, 'report-texts'), { summaries: 0, insights: 0 });
});

test('a wrong token ends the text job without retries', async () => {
  const pool = {
    connect: async () => ({ query: async () => ({ rows: [{ period: 'day' }] }), release() {} }),
  };
  const queues = reportQueues({
    pool: pool as never,
    service: async () => Promise.reject(new HttpError(401, 'shared-ai answered 401')),
    ownerUserId: 'owner',
    notify: undefined,
    log: () => {},
  });
  await assert.rejects(run(queues, 'report-texts'), { name: 'NonRetryable' });
});

test('the reports', withoutDb, async (t) => {
  const { owner, pool, grant } = await scratchDb(t);
  await owner.query(migrationSql('005_assistant.sql'));
  await owner.query(migrationSql('006_app_insights.sql'));
  await grant();
  const setUp = (ownerUserId: string, now: string) => {
    const fake = fakeService();
    const sent: Notification[] = [];
    const queues = reportQueues({
      pool,
      service: fake.service,
      ownerUserId,
      notify: async (_userId, notification) => void sent.push(notification),
      now: () => seoul(now),
      log: () => {},
    });
    return { ...fake, sent, queues };
  };

  await t.test('a second run stores nothing new; the text of Claude is added once', async () => {
    const { state, sent, queues, calls } = setUp('twice', '2099-01-02T07:00');
    assert.deepEqual(await run(queues, 'report-day'), { written: true });
    assert.deepEqual(await run(queues, 'report-texts'), { summaries: 0, insights: 0 });
    const [first] = await listReports(pool, 'twice', 'day');
    assert.equal(first?.summary, null);
    assert.deepEqual(first?.data.past.kinds, [{ kind: 'study', planned: 1, done: 1 }]);
    assert.deepEqual(first?.data.headlines, [{ app: 'study-log', headline: '2 reviews due' }]);

    assert.deepEqual(await run(queues, 'report-day'), { written: false });
    assert.equal((await listReports(pool, 'twice', 'day')).length, 1);
    assert.equal(sent[0]?.slot, '2099-01-02');
    assert.deepEqual(sent[1], sent[0], 'the same slot, which the notifier sends once');

    state.reviews = reviews;
    assert.deepEqual(await run(queues, 'report-texts'), { summaries: 1, insights: 0 });
    state.reviews = { day: { ...reviews['day'], body: 'Another text' } };
    calls.length = 0;
    assert.deepEqual(await run(queues, 'report-texts'), { summaries: 0, insights: 0 });
    assert.ok(
      !calls.some(({ path }) => path === 'review'),
      'nothing is missing, so nothing is asked',
    );
    assert.equal((await listReports(pool, 'twice', 'day'))[0]?.summary, 'About the day');
    assert.deepEqual(await listReports(pool, 'other', 'day'), []);
  });

  await t.test('week and month: only the text of the same period is used', async () => {
    const week = setUp('periods', '2099-01-04T20:00');
    week.state.reviews = reviews;
    await run(week.queues, 'report-week');
    assert.equal(week.sent.length, 0, 'the weekly review has its own notification');
    await run(setUp('periods', '2099-01-01T09:00').queues, 'report-month');
    assert.deepEqual(await run(week.queues, 'report-texts'), { summaries: 1, insights: 0 });
    assert.equal((await listReports(pool, 'periods', 'week'))[0]?.summary, 'About the week');
    const [month] = await listReports(pool, 'periods', 'month');
    assert.deepEqual(
      [month?.start, month?.end, month?.summary],
      ['2098-12-01', '2098-12-31', null],
    );
  });

  await t.test('an app that is down is waited for, and named in the last try', async () => {
    const { state, queues } = setUp('down', '2099-01-02T07:00');
    state.down = true;
    await assert.rejects(run(queues, 'report-day', 3), /did not answer/);
    assert.deepEqual(await listReports(pool, 'down', 'day'), []);
    assert.deepEqual(await run(queues, 'report-day', 4), { written: true });
    assert.deepEqual((await listReports(pool, 'down', 'day'))[0]?.data.missing, ['study-log']);
  });

  await t.test(
    'insights are kept once per job and period, and asked for since the newest',
    async () => {
      const { state, queues, calls } = setUp('insights', '2099-01-02T07:00');
      state.insights = [
        insight('study-log', '2099-01-01', '2099-01-02T00:00:00.123Z'),
        insight('mock-trading', '2099-01-01', '2099-01-02T00:01:00.000Z'),
      ];
      assert.deepEqual(await run(queues, 'report-texts'), { summaries: 0, insights: 2 });
      state.insights.push(insight('study-log', '2099-01-02', '2099-01-03T00:00:00.000Z'));
      assert.deepEqual(await run(queues, 'report-texts'), { summaries: 0, insights: 1 });
      assert.equal(calls.at(-1)?.body['since'], '2099-01-02T00:01:00.000Z');
      assert.deepEqual(
        (await listInsights(pool, 'insights', 'study-log')).map(({ title }) => title),
        ['Insight 2099-01-02', 'Insight 2099-01-01'],
      );
      assert.deepEqual(await listInsights(pool, 'other', undefined), []);
    },
  );

  await t.test('the routes answer for the signed-in user', async () => {
    const auth: express.RequestHandler = (req, _res, next) => {
      (req as { user?: unknown }).user = { id: req.get('x-user') ?? 'insights' };
      next();
    };
    await withApi(createApp(pool, { auth }), async (call) => {
      const latest = await call('/api/insights/latest');
      expectResponse(operations, 'GET /api/insights/latest', latest);
      assert.deepEqual(
        (latest.data as unknown as Insight[]).map(({ app, start }) => [app, start]),
        [
          ['mock-trading', '2099-01-01'],
          ['study-log', '2099-01-02'],
        ],
      );
      const all = await call('/api/insights?app=study-log');
      expectResponse(operations, 'GET /api/insights', all);
      assert.equal((all.data as unknown as Insight[]).length, 2);
      const reports = await call('/api/reports?period=day', { headers: { 'x-user': 'twice' } });
      expectResponse(operations, 'GET /api/reports', reports);
      assert.equal((reports.data as unknown as Report[])[0]?.start, '2099-01-02');
      assert.equal((await call('/api/reports?period=year')).status, 400);
    });
  });
});
