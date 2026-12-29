import assert from 'node:assert/strict';
import test from 'node:test';

import type express from 'express';

import { type AiService, createAiService } from '../src/ai-service.js';
import { createApp } from '../src/app.js';
import { type Schedule, type ScheduleItem, scheduleRangeSchema } from '../src/contract.js';
import { operations } from '../src/openapi.js';
import { readSchedule } from '../src/schedule.js';
import { HttpError } from '../src/standard/http.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';
import { withApi } from './standard/api.js';
import { expectResponse } from './standard/response.js';

const RANGE = { from: '2099-01-01', to: '2099-01-14' };
const plan = (id: string, start: string, change: Partial<ScheduleItem> = {}): ScheduleItem => ({
  id,
  kind: 'study',
  title: `Plan ${id}`,
  start,
  minutes: 60,
  fixed: false,
  status: 'planned',
  path: '/plans',
  ...change,
});

type Input = { input: { from: string; to: string }; actingUser: string };
/** shared-ai over a table: what each app answers; an app that is not listed is unknown (404). */
const fakeService =
  (apps: Record<string, (input: Input) => unknown>): AiService =>
  async (path, body) => {
    const app = path.replace(/^tools\/(.*)__schedule_items$/, '$1').replaceAll('_', '-');
    const answer = apps[app];
    if (!answer) throw new HttpError(404, `shared-ai answered 404 for ${path}`);
    return { result: { items: answer(body as Input) } };
  };
const down = () => {
  throw new HttpError(503, 'shared-ai answered 503');
};

test('the range is checked', () => {
  const problem = (range: object) => scheduleRangeSchema.safeParse(range).error?.issues[0]?.message;
  assert.equal(problem(RANGE), undefined);
  assert.equal(problem({ from: '2099-01-01', to: '2099-03-03' }), undefined);
  assert.equal(problem({ from: '2099-01-01', to: '2099-03-04' }), 'Ask for at most 62 days');
  assert.equal(problem({ from: '2099-01-02', to: '2099-01-01' }), 'The end is before the start');
  assert.equal(problem({ from: 'today', to: '2099-01-01' }), 'Enter a date');
});

test('the service call carries the token only in the header', async () => {
  const calls: { url: string; init: RequestInit }[] = [];
  const service = createAiService({
    url: 'http://shared-ai-api:3111/',
    token: 'secret-token',
    fetchImpl: (async (url: string, init: RequestInit) => {
      calls.push({ url, init });
      return new Response('{"ok":true}', { status: calls.length === 1 ? 200 : 401 });
    }) as unknown as typeof fetch,
  });
  assert.deepEqual(await service('review', { period: 'day' }), { ok: true });
  assert.equal(calls[0]?.url, 'http://shared-ai-api:3111/api/service/review');
  assert.equal(calls[0]?.init.body, '{"period":"day"}');
  assert.deepEqual(calls[0]?.init.headers, {
    'content-type': 'application/json',
    authorization: 'Bearer secret-token',
  });
  await assert.rejects(
    service('review', {}),
    (error) => error instanceof HttpError && error.status === 401 && !/secret/.test(error.message),
  );
});

test('the schedule', withoutDb, async (t) => {
  const { owner, pool, grant } = await scratchDb(t);
  await owner.query(migrationSql('005_assistant.sql'));
  await grant();
  const lines: Record<string, unknown>[] = [];
  const read = (userId: string, service: AiService | undefined, range = RANGE) =>
    readSchedule({ pool, service, userId, range, log: (line) => void lines.push(line) });
  const statusOf = (schedule: Schedule, app: string) =>
    schedule.apps.find((entry) => entry.app === app)?.status;
  const ids = (schedule: Schedule) => schedule.items.map((item) => `${item.app}/${item.id}`);

  await t.test(
    'the apps are merged in time order; one app down does not stop the rest',
    async () => {
      const asked: Input[] = [];
      const schedule = await read(
        'merge',
        fakeService({
          'study-log': (input) => {
            asked.push(input);
            return [plan('a', '2099-01-02'), plan('b', '2099-01-01')];
          },
          'job-hunt': () => [plan('i', '2099-01-01T14:00:00+09:00', { kind: 'interview' })],
          'plan-routine': () => [plan('r', '2099-01-01')],
          'cert-manager': down,
        }),
      );
      assert.deepEqual(asked, [{ input: RANGE, actingUser: 'merge' }]);
      assert.deepEqual(ids(schedule), [
        'plan-routine/r',
        'study-log/b',
        'job-hunt/i',
        'study-log/a',
      ]);
      assert.equal(statusOf(schedule, 'study-log'), 'fresh');
      assert.equal(statusOf(schedule, 'cert-manager'), 'unavailable');
      assert.equal(statusOf(schedule, 'workout-memo'), 'not_connected');
      assert.equal(lines.length, 2);
    },
  );

  await t.test('an app that stops answering keeps its last plans, for that user only', async () => {
    await read(
      'cache',
      fakeService({ 'study-log': () => [plan('a', '2099-01-01'), plan('b', '2099-01-14')] }),
    );
    for (const service of [fakeService({ 'study-log': down }), fakeService({})]) {
      const schedule = await read('cache', service, { from: '2099-01-02', to: '2099-01-15' });
      assert.deepEqual(ids(schedule), ['study-log/b'], 'only the days asked for');
      assert.equal(statusOf(schedule, 'study-log'), 'cached');
      assert.ok(schedule.apps.find((entry) => entry.app === 'study-log')?.fetchedAt);
    }
    assert.deepEqual(ids(await read('someone-else', fakeService({}))), []);
  });

  await t.test('an answer against the contract counts as no answer', async () => {
    const bad = [
      [plan('a', '2099-01-01T14:00:00Z')],
      [plan('a', '2099-01-01', { path: '//evil.example' })],
      'nothing',
    ];
    for (const items of bad)
      assert.equal(
        statusOf(await read('bad', fakeService({ 'study-log': () => items })), 'study-log'),
        'unavailable',
      );
  });

  await t.test('a full answer is asked for again in halves', async () => {
    const windows: string[] = [];
    const schedule = await read(
      'full',
      fakeService({
        'plan-routine': ({ input }) => {
          windows.push(`${input.from}..${input.to}`);
          const count = input.from === RANGE.from && input.to === RANGE.to ? 200 : 120;
          return Array.from({ length: count }, (_, i) => plan(`${input.from}-${i}`, input.from));
        },
      }),
    );
    assert.deepEqual(windows, [
      '2099-01-01..2099-01-14',
      '2099-01-01..2099-01-07',
      '2099-01-08..2099-01-14',
    ]);
    assert.equal(schedule.items.length, 240);
  });

  await t.test('the kept answers do not pile up', async () => {
    const service = fakeService({ 'study-log': () => [] });
    await read('tidy', service, { from: '2026-01-01', to: '2026-01-14' });
    await read('tidy', service, { from: '2099-01-02', to: '2099-01-03' });
    await read('tidy', service);
    await read('tidy', service);
    const { rows } = await owner.query(
      `SELECT window_from::text AS from FROM app_items_cache WHERE user_id = 'tidy'`,
    );
    assert.deepEqual(rows, [{ from: '2099-01-01' }]);
  });

  await t.test('the route answers for the signed-in user', async () => {
    const auth: express.RequestHandler = (req, _res, next) => {
      (req as { user?: unknown }).user = { id: 'route' };
      next();
    };
    const service = fakeService({ 'study-log': () => [plan('a', '2099-01-01')] });
    await withApi(createApp(pool, { auth, service }), async (call) => {
      const answer = await call('/api/schedule?from=2099-01-01&to=2099-01-14');
      expectResponse(operations, 'GET /api/schedule', answer);
      assert.deepEqual(ids(answer.data as Schedule), ['study-log/a']);
      const wrong = await call('/api/schedule?from=2099-01-01');
      expectResponse(operations, 'GET /api/schedule', wrong);
      assert.equal(wrong.status, 400);
    });
    await withApi(createApp(pool, { auth }), async (call) => {
      const answer = await call('/api/schedule?from=2099-01-01&to=2099-01-14');
      assert.deepEqual(answer.data, { connected: false, items: [], apps: [] });
    });
  });
});
