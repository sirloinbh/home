import assert from 'node:assert/strict';
import test from 'node:test';

import type express from 'express';

import type { AiService } from '../src/ai-service.js';
import { createApp } from '../src/app.js';
import type { Plan, RuleInput, ScheduleItem } from '../src/contract.js';
import type { Notification } from '../src/notifier.js';
import { operations } from '../src/openapi.js';
import { answerBlocks, makePlan, planNotifications, planQueue } from '../src/plan.js';
import { HttpError } from '../src/standard/http.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';
import { withApi } from './standard/api.js';
import { expectResponse } from './standard/response.js';

// Sunday evening: the plan is for Monday 2099-01-05 to Sunday 2099-01-11.
const now = new Date('2099-01-04T21:00:00+09:00');
const interview: ScheduleItem = {
  id: 'i',
  kind: 'interview',
  title: 'Acme interview',
  start: '2099-01-08T14:00:00+09:00',
  minutes: 60,
  fixed: true,
  status: 'planned',
  path: '/applications/3',
};
const service =
  (items: () => ScheduleItem[]): AiService =>
  async (path) => {
    if (path !== 'tools/job_hunt__schedule_items') throw new HttpError(404, 'unknown');
    return { result: { items: items() } };
  };
const oneInterview = service(() => [interview]);
const twoAtOnce = service(() => [interview, { ...interview, id: 'j', title: 'Second' }]);
const down = service(() => {
  throw new HttpError(503, 'down');
});
const preparation: RuleInput = {
  rule: {
    kind: 'event_preparation',
    event: 'interview',
    blocks: 2,
    minutes: 60,
    daysBefore: 3,
    lightWorkout: false,
  },
  priority: 1,
  enabled: true,
};
const log = () => {};

test('a plan becomes at most two notifications, with a slot that changes only with something new', () => {
  const block = (id: number, status: 'proposed' | 'confirmed') => ({
    id,
    kind: 'study' as const,
    title: 'Study',
    start: now.toISOString(),
    minutes: 60,
    app: null,
    itemId: null,
    status,
  });
  const empty: Plan = { current: true, blocks: [block(9, 'confirmed')], conflicts: [] };
  assert.deepEqual(planNotifications(empty), []);
  const [proposal, conflict] = planNotifications({
    ...empty,
    blocks: [block(3, 'proposed'), block(4, 'proposed')],
    conflicts: [{ kind: 'overlap', day: '2099-01-08', titles: ['A', 'B'] }],
  });
  assert.equal(proposal?.title, '2 proposals for your schedule');
  assert.equal(proposal?.slot, '4');
  assert.equal(conflict?.title, '1 conflict in your schedule');
  assert.equal(conflict?.body, 'A and B are at the same time.');
  assert.deepEqual([proposal?.url, conflict?.url], ['/schedule', '/schedule']);
});

test('without the service or an owner the job plans nothing', async () => {
  const options = { pool: undefined as never, notify: undefined, log };
  for (const [ai, ownerUserId] of [
    [undefined, 'owner'],
    [oneInterview, undefined],
  ] as const)
    assert.deepEqual(
      await planQueue({ ...options, service: ai, ownerUserId }).handler({}, {} as never),
      { planned: false },
    );
});

test('the stored plan', withoutDb, async (t) => {
  const { owner, pool, grant } = await scratchDb(t);
  await owner.query(migrationSql('005_assistant.sql'));
  await grant();
  const addRule = (userId: string) =>
    owner.query(
      `INSERT INTO assistant_rules (user_id, kind, config)
       VALUES ($1, 'event_preparation', $2)`,
      [userId, JSON.stringify(preparation.rule)],
    );
  const make = (userId: string, ai: AiService | null = oneInterview) =>
    makePlan({ pool, service: ai ?? undefined, userId, now, log });
  const rowsOf = async (userId: string) =>
    (
      await owner.query(
        `SELECT id, title, starts_at, status, updated_at FROM planned_blocks WHERE user_id = $1 ORDER BY id`,
        [userId],
      )
    ).rows;

  await t.test('a second run changes nothing, and neither do two at once', async () => {
    await addRule('twice');
    const [first, same] = await Promise.all([make('twice'), make('twice')]);
    assert.equal(first.blocks.length, 2);
    assert.deepEqual(same, first);
    const before = await rowsOf('twice');
    assert.equal(before.length, 2);
    assert.deepEqual(await make('twice'), first);
    assert.deepEqual(await rowsOf('twice'), before);
  });

  await t.test('the owner confirms one and declines one; both answers stay', async () => {
    await addRule('answer');
    const [one, two] = (await make('answer')).blocks;
    assert.equal(await answerBlocks(pool, 'other', { ids: [one!.id], status: 'confirmed' }), 0);
    assert.equal(await answerBlocks(pool, 'answer', { ids: [one!.id], status: 'confirmed' }), 1);
    assert.equal(await answerBlocks(pool, 'answer', { ids: [two!.id], status: 'declined' }), 1);
    assert.equal(await answerBlocks(pool, 'answer', { ids: [two!.id], status: 'confirmed' }), 0);
    const after = (await make('answer')).blocks;
    assert.deepEqual(after[0], { ...one, status: 'confirmed' });
    assert.ok(after.every(({ id, start }) => id !== two!.id && start !== two!.start));
    // A confirmed block can be taken back.
    assert.equal(await answerBlocks(pool, 'answer', { ids: [one!.id], status: 'declined' }), 1);
  });

  await t.test(
    'an event that is gone takes its proposals along, not a confirmed block',
    async () => {
      await addRule('gone');
      const [one] = (await make('gone')).blocks;
      await answerBlocks(pool, 'gone', { ids: [one!.id], status: 'confirmed' });
      const { blocks } = await make(
        'gone',
        service(() => []),
      );
      assert.deepEqual(
        blocks.map(({ id }) => id),
        [one!.id],
      );
    },
  );

  await t.test('while an app does not answer, the last proposals stay', async () => {
    await addRule('down');
    const first = await make('down');
    assert.deepEqual(await make('down', down), { ...first, current: false });
    assert.deepEqual(await make('down', null), { ...first, current: false });
  });

  await t.test('the nightly job tells the owner; a rule change does not', async () => {
    await addRule('owner');
    const sent: Notification[] = [];
    const queue = planQueue({
      pool,
      service: twoAtOnce,
      ownerUserId: 'owner',
      notify: async (_userId, notification) => void sent.push(notification),
      now: () => now,
      log,
    });
    await queue.handler({ userId: 'owner' }, {} as never);
    assert.equal(sent.length, 0);
    await queue.handler({}, {} as never);
    assert.deepEqual(
      sent.map(({ kind }) => kind),
      ['proposal', 'conflict'],
    );
    await queue.handler({}, {} as never);
    assert.deepEqual(
      sent.slice(2),
      sent.slice(0, 2),
      'the same slot, which the notifier sends once',
    );
    const failing = planQueue({
      pool,
      service: down,
      ownerUserId: 'owner',
      notify: undefined,
      log,
    });
    await assert.rejects(async () => failing.handler({}, {} as never), /did not answer/);
  });

  await t.test('the routes plan and answer for the signed-in user', async () => {
    const auth: express.RequestHandler = (req, _res, next) => {
      (req as { user?: unknown }).user = { id: 'route' };
      next();
    };
    const replanned: string[] = [];
    const app = createApp(pool, {
      auth,
      service: oneInterview,
      replan: (userId) => void replanned.push(userId),
    });
    await withApi(app, async (call) => {
      const plan = await call('/api/plan', { method: 'POST' });
      expectResponse(operations, 'POST /api/plan', plan);
      assert.equal((plan.data as Plan).current, true);
      const answer = (body: object) => call('/api/plan/answer', { method: 'POST', body: body });
      const none = await answer({ ids: [999_999], status: 'confirmed' });
      expectResponse(operations, 'POST /api/plan/answer', none);
      assert.deepEqual(none.data, { changed: 0 });
      const wrong = await answer({ ids: [], status: 'done' });
      assert.equal(wrong.status, 400);
      const rule = await call('/api/rules', { method: 'POST', body: preparation });
      assert.equal(rule.status, 201);
      assert.deepEqual(replanned, ['route']);
    });
  });
});
