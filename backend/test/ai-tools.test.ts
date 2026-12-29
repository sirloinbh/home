import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import test from 'node:test';

import express from 'express';
import type { Pool } from 'pg';

import type { AiService } from '../src/ai-service.js';
import { planTools } from '../src/ai-tools.js';
import { createApp } from '../src/app.js';
import type { ScheduleItem } from '../src/contract.js';
import { createErrorHandler, HttpError } from '../src/routes/shared.js';
import { registerToolRoutes } from '../src/standard/tools.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';
import { type ApiCall, withApi } from './standard/api.js';

// #35 The plan tools as shared-ai calls them: a signed token per call. All plans and people here are invented.

const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const toolsPublicKey = publicKey.export({ type: 'spki', format: 'pem' }).toString();
const encoded = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
const bearer = (tool: string, access: 'read' | 'write', owner = 'owner') => {
  const iat = Math.floor(Date.now() / 1000);
  const claims = { iss: 'shared-ai', aud: 'home', sub: owner, client: 'ai-shell' };
  const call = { scope: `home:${access}`, iat, exp: iat + 60, tool, jti: randomUUID() };
  const body = `${encoded({ alg: 'EdDSA', typ: 'JWT' })}.${encoded({ ...claims, ...call })}`;
  const signature = sign(null, Buffer.from(body), privateKey).toString('base64url');
  return { authorization: `Bearer ${body}.${signature}` };
};

type Block = { id: number; title: string; start: string; status: string };
const caller =
  (call: ApiCall) =>
  async (tool: string, body: object = {}, owner = 'owner', access?: 'read' | 'write') => {
    const scope = access ?? (tool === 'list_plan' ? 'read' : 'write');
    const { status, data } = await call(`/internal/tools/${tool}`, {
      method: 'POST',
      body,
      headers: bearer(tool, scope, owner),
    });
    return { status, error: data['error'], result: data['result'] as Record<string, unknown> };
  };

test('GET /internal/tools lists the plan tools, and every write tool asks for confirmation', async () => {
  const pool = {} as Pool;
  await withApi(createApp(pool, { toolsPublicKey }), async (call) => {
    const { status, data } = await call('/internal/tools', { headers: bearer('@list', 'read') });
    assert.equal(status, 200);
    const tools = data['tools'] as { name: string; scope: string; annotations: object }[];
    // shared-ai asks the owner before each tool with the write scope; MCP clients read the annotations.
    const asks = { readOnlyHint: false, destructiveHint: true };
    assert.deepEqual(
      tools.map(({ name, scope, annotations }) => ({ name, scope, annotations })),
      [
        {
          name: 'list_plan',
          scope: 'home:read',
          annotations: { readOnlyHint: true, destructiveHint: false },
        },
        { name: 'propose_plan', scope: 'home:write', annotations: asks },
        { name: 'confirm_blocks', scope: 'home:write', annotations: asks },
        { name: 'move_block', scope: 'home:write', annotations: asks },
      ],
    );
    assert.equal((await call('/internal/tools')).status, 401);
  });
  await withApi(createApp(pool), async (call) => {
    const { status } = await call('/internal/tools', { headers: bearer('@list', 'read') });
    assert.equal(status, 404, 'without the key there are no tools');
  });
});

test('the plan tools change the plan of the caller', withoutDb, async (t) => {
  const { owner: admin, pool, grant } = await scratchDb(t);
  await admin.query(migrationSql('002_audit_log.sql'));
  await admin.query(migrationSql('005_assistant.sql'));
  await grant();
  // Sunday evening: the plan is for Monday 2099-01-05 to Sunday 2099-01-11.
  const now = () => new Date('2099-01-04T21:00:00+09:00');
  const workout: ScheduleItem = {
    id: 'w',
    kind: 'workout',
    title: 'Leg day',
    start: '2099-01-06',
    minutes: 60,
    fixed: false,
    status: 'planned',
    path: '/routines',
  };
  let down = false;
  const service: AiService = async (path) => {
    if (path !== 'tools/workout_memo__schedule_items') throw new HttpError(404, 'unknown');
    if (down) throw new HttpError(503, 'down');
    return { result: { items: [workout] } };
  };
  await admin.query(
    `INSERT INTO assistant_rules (user_id, kind, config) VALUES ('owner', 'project_time', $1)`,
    [
      JSON.stringify({
        kind: 'project_time',
        project: 'Bird house',
        hoursPerWeek: 2,
        minBlockMinutes: 120,
      }),
    ],
  );
  const app = express();
  app.use(express.json());
  registerToolRoutes(app, {
    app: 'home',
    tools: planTools({ pool, service, now }),
    pool,
    publicKey: toolsPublicKey,
    requireBinding: true,
  });
  app.use(createErrorHandler());

  await withApi(app, async (api) => {
    const run = caller(api);
    const list = async (owner?: string) =>
      (await run('list_plan', {}, owner)).result['blocks'] as Block[];

    assert.deepEqual(await list(), [], 'listing plans nothing');
    const proposed = await run('propose_plan');
    assert.equal(proposed.status, 200);
    assert.equal(proposed.result['current'], true);
    const blocks = proposed.result['blocks'] as Block[];
    assert.deepEqual(await list(), blocks);
    const legs = blocks.find(({ title }) => title === 'Leg day')!;
    const project = blocks.find(({ title }) => title === 'Bird house')!;
    assert.equal(legs.start, '2099-01-06T09:00+09:00');
    assert.ok(blocks.every(({ status }) => status === 'proposed'));

    // A read token cannot change anything, and another user sees and changes nothing.
    assert.equal((await run('confirm_blocks', { ids: [legs.id] }, 'owner', 'read')).status, 403);
    assert.deepEqual(await list('someone-else'), []);
    const others = await run('confirm_blocks', { ids: [legs.id] }, 'someone-else');
    assert.deepEqual(others.result, { confirmed: [], notConfirmed: [legs.id] });
    const start = '2099-01-06T19:00:00+09:00';
    assert.equal((await run('move_block', { id: legs.id, start }, 'someone-else')).status, 404);
    assert.deepEqual(await list(), blocks);

    const confirmed = await run('confirm_blocks', { ids: [project.id, 999_999] });
    assert.deepEqual(confirmed.result, { confirmed: [project.id], notConfirmed: [999_999] });

    // Moved to the evening: confirmed, so planning again keeps the time and does not propose the workout twice.
    const moved = await run('move_block', { id: legs.id, start });
    assert.equal(moved.status, 200);
    const block = { ...legs, start: '2099-01-06T19:00+09:00', status: 'confirmed' };
    assert.deepEqual(moved.result, { block, overlaps: [] });
    const again = (await run('propose_plan')).result['blocks'] as Block[];
    assert.deepEqual(
      again.filter(({ title }) => title === 'Leg day'),
      [block],
    );

    const wrong = (id: number, time: string) => run('move_block', { id, start: time });
    const otherDay = await wrong(legs.id, '2099-01-07T19:00:00+09:00');
    assert.equal(otherDay.status, 409);
    assert.match(String(otherDay.error), /belongs to workout-memo/);
    assert.equal((await wrong(project.id, '2099-01-04T20:00:00+09:00')).status, 400, 'the past');
    assert.equal((await wrong(project.id, '2099-01-08T20:00:00')).status, 400, 'no offset');

    const onTop = await run('move_block', { id: project.id, start: '2099-01-06T19:30:00+09:00' });
    assert.deepEqual(
      (onTop.result['overlaps'] as Block[]).map(({ id }) => id),
      [legs.id],
    );

    down = true;
    const before = await list();
    const old = await run('propose_plan');
    assert.equal(old.result['current'], false);
    assert.deepEqual(await list(), before, 'an app is down: nothing is planned again');
  });

  const { rows } = await admin.query(
    `SELECT entity_id, before, after FROM audit_log
     WHERE tool = 'move_block' AND result = 'ok' ORDER BY id LIMIT 1`,
  );
  assert.deepEqual(rows[0]?.after, { start: '2099-01-06T10:00:00.000Z', status: 'confirmed' });
  assert.equal(rows[0]?.before.status, 'proposed');
});
