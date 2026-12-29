import assert from 'node:assert/strict';
import test from 'node:test';

import type express from 'express';

import { createApp } from '../src/app.js';
import { operations } from '../src/openapi.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';
import { withApi } from './standard/api.js';
import { expectResponse } from './standard/response.js';

test('the notification settings routes', withoutDb, async (t) => {
  const { owner, pool, grant } = await scratchDb(t);
  await owner.query(migrationSql('005_assistant.sql'));
  await grant();
  const auth: express.RequestHandler = (req, _res, next) => {
    (req as { user?: unknown }).user = { id: req.get('x-test-user') };
    next();
  };
  await withApi(createApp(pool, { auth }), async (call) => {
    const list = async (user: string) => {
      const answer = await call('/api/notification-settings', { headers: { 'x-test-user': user } });
      expectResponse(operations, 'GET /api/notification-settings', answer);
      return answer.data as unknown as { kind: string; leadMinutes: number[] }[];
    };
    const save = async (kind: string, body: unknown) => {
      const answer = await call(`/api/notification-settings/${kind}`, {
        method: 'PUT',
        headers: { 'x-test-user': 'a' },
        body,
      });
      expectResponse(operations, 'PUT /api/notification-settings/:kind', answer);
      return answer;
    };
    assert.deepEqual(
      (await list('a')).map(({ kind }) => kind),
      ['reminder', 'urgent', 'conflict', 'proposal', 'report'],
    );
    const input = { channels: ['web-push'], leadMinutes: [10, 60, 10], eveningBefore: false };
    const saved = await save('reminder', input);
    assert.deepEqual(saved.data, {
      kind: 'reminder',
      channels: ['web-push'],
      leadMinutes: [60, 10],
      eveningBefore: false,
    });
    assert.equal((await save('reminder', { ...input, leadMinutes: [30] })).status, 200);
    assert.deepEqual((await list('a'))[0]?.leadMinutes, [30]);
    // Another user keeps the default.
    assert.equal((await save('reminder', { ...input, leadMinutes: [120] })).status, 200);
    assert.deepEqual((await list('b'))[0]?.leadMinutes, [30]);
    assert.equal((await save('party', input)).status, 404);
    assert.equal((await save('reminder', { ...input, channels: ['fax'] })).status, 400);
    assert.equal((await save('reminder', { ...input, leadMinutes: [1] })).status, 400);
  });
});
