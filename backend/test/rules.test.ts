import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import type express from 'express';

import { createApp } from '../src/app.js';
import { type RuleInput, ruleInputSchema, type SavedRule } from '../src/contract.js';
import { operations } from '../src/openapi.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';
import { listenLocally } from './standard/api.js';
import { expectResponse } from './standard/response.js';

const input = (rule: RuleInput['rule']): RuleInput => ({ rule, priority: 1, enabled: true });
const samples: RuleInput[] = [
  input({
    kind: 'weekly_target',
    activity: 'workout',
    sessions: 3,
    minutes: 60,
    preferredFrom: '07:00',
    preferredTo: '08:30',
    notOnConsecutiveDays: true,
  }),
  input({
    kind: 'daily_target',
    activity: 'study',
    minutes: 90,
    preferredAfter: '20:00',
    maxBlocks: 2,
    minBlockMinutes: 45,
  }),
  input({
    kind: 'project_time',
    project: 'project-standards',
    hoursPerWeek: 4,
    minBlockMinutes: 60,
  }),
  input({
    kind: 'event_preparation',
    event: 'interview',
    blocks: 2,
    minutes: 60,
    daysBefore: 3,
    lightWorkout: true,
  }),
  input({
    kind: 'limits',
    sleepFrom: '00:00',
    sleepTo: '07:00',
    quietFrom: '23:00',
    quietTo: '07:00',
    gapMinutes: 15,
    maxMinutesPerWorkday: 180,
  }),
];

test('the schema takes each kind and names the field that is wrong', () => {
  for (const sample of samples) assert.deepEqual(ruleInputSchema.parse(sample), sample);
  const wrong = (index: number, change: object) =>
    ruleInputSchema
      .safeParse({ ...samples[index], rule: { ...samples[index]!.rule, ...change } })
      .error?.issues.map((issue) => issue.path.join('.'));
  assert.deepEqual(wrong(0, { sessions: 0 }), ['rule.sessions']);
  assert.deepEqual(wrong(0, { preferredTo: null }), ['rule.preferredTo']);
  assert.deepEqual(wrong(0, { preferredTo: '06:00' }), ['rule.preferredTo']);
  assert.deepEqual(wrong(1, { minBlockMinutes: 120 }), ['rule.minBlockMinutes']);
  assert.deepEqual(wrong(2, { project: '  ' }), ['rule.project']);
  assert.deepEqual(wrong(2, { minBlockMinutes: 600 }), ['rule.minBlockMinutes']);
  assert.deepEqual(wrong(3, { event: 'party' }), ['rule.event']);
  assert.deepEqual(wrong(4, { quietFrom: '25:00' }), ['rule.quietFrom']);
  assert.deepEqual(wrong(4, { sleepTo: '00:00' }), ['rule.sleepTo']);
});

test('the rule routes', withoutDb, async (t) => {
  const { owner, pool, grant } = await scratchDb(t);
  await owner.query(migrationSql('005_assistant.sql'));
  await grant();
  // The sign-in stand-in: the test names the user in a header.
  const auth: express.RequestHandler = (req, _res, next) => {
    (req as { user?: unknown }).user = { id: req.get('x-test-user') };
    next();
  };
  const server = createServer(createApp(pool, { auth }));
  const port = await listenLocally(server);
  t.after(async () => void server.close());
  const call = async (user: string, method: string, path: string, body?: unknown) => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'x-test-user': user, 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    const data = res.status === 204 ? undefined : ((await res.json()) as unknown);
    if (res.status !== 204)
      expectResponse(operations, `${method} ${path.replace(/\/[^/]*\d[^/]*$/, '/:id')}`, {
        status: res.status,
        data,
      });
    return { status: res.status, data };
  };
  const list = async (user: string) => (await call(user, 'GET', '/api/rules')).data as SavedRule[];

  await t.test('each kind is saved and listed as it was sent', async () => {
    for (const sample of samples)
      assert.equal((await call('a', 'POST', '/api/rules', sample)).status, 201);
    assert.deepEqual(
      (await list('a')).map(({ id: _id, ...rest }) => rest),
      samples,
    );
  });

  await t.test('a second set of limits is refused, also through a change', async () => {
    const second = await call('a', 'POST', '/api/rules', samples[4]);
    assert.deepEqual(second, {
      status: 409,
      data: { error: 'The limits are already set. Change that rule instead.' },
    });
    const [first] = await list('a');
    assert.equal((await call('a', 'PUT', `/api/rules/${first!.id}`, samples[4])).status, 409);
    assert.equal((await call('b', 'POST', '/api/rules', samples[4])).status, 201);
  });

  await t.test('a rule is changed, turned off and removed', async () => {
    const [first] = await list('a');
    const path = `/api/rules/${first!.id}`;
    const changed = { ...samples[1]!, priority: 2, enabled: false };
    assert.deepEqual((await call('a', 'PUT', path, changed)).data, { id: first!.id, ...changed });
    assert.equal((await call('a', 'DELETE', path)).status, 204);
    assert.equal((await call('a', 'DELETE', path)).status, 404);
    assert.equal((await list('a')).length, 4);
  });

  await t.test('invalid input is a 400 that names the field', async () => {
    const bad = { ...samples[0], rule: { ...samples[0]!.rule, sessions: 99 } };
    const answer = await call('a', 'POST', '/api/rules', bad);
    assert.equal(answer.status, 400);
    assert.deepEqual((answer.data as { fields: unknown }).fields, [
      { path: 'rule.sessions', message: 'Enter a whole number from 1 to 21' },
    ]);
    assert.equal((await call('a', 'DELETE', '/api/rules/0x1')).status, 400);
  });

  await t.test('another user cannot see, change or remove a rule', async () => {
    const [mine] = await list('a');
    const path = `/api/rules/${mine!.id}`;
    assert.equal(
      (await list('b')).some((rule) => rule.id === mine!.id),
      false,
    );
    assert.equal((await call('b', 'PUT', path, samples[2])).status, 404);
    assert.equal((await call('b', 'DELETE', path)).status, 404);
    assert.deepEqual((await list('a'))[0], mine);
  });
});
