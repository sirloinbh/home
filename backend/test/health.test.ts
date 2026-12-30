import assert from 'node:assert/strict';
import type { AddressInfo } from 'node:net';
import test from 'node:test';

import type { Pool } from 'pg';

import { createApp } from '../src/app.js';
import { operations } from '../src/openapi.js';
import { expectResponse } from './standard/response.js';

// A stand-in pool: these tests check routing and error shapes without a database.
function fakePool(query: () => Promise<unknown>) {
  return { query } as unknown as Pool;
}

async function get(pool: Pool, path: string, init?: RequestInit) {
  const server = createApp(pool).listen(0);
  try {
    const { port } = server.address() as AddressInfo;
    const res = await fetch(`http://127.0.0.1:${port}${path}`, init);
    return { status: res.status, body: (await res.json()) as unknown };
  } finally {
    server.close();
  }
}

test('GET /api/health answers ok and the deployed commit when the database responds', async (t) => {
  const before = process.env['APP_COMMIT'];
  t.after(() => {
    if (before === undefined) delete process.env['APP_COMMIT'];
    else process.env['APP_COMMIT'] = before;
  });
  process.env['APP_COMMIT'] = '0123456789ab';
  const res = await get(
    fakePool(async () => ({ rows: [] })),
    '/api/health',
  );
  assert.deepEqual(res, { status: 200, body: { status: 'ok', commit: '0123456789ab' } });
  expectResponse(operations, 'GET /api/health', { status: res.status, data: res.body });
});

test('GET /api/health reports an English error when the database is down', async () => {
  const res = await get(
    fakePool(async () => {
      throw new Error('connect ECONNREFUSED');
    }),
    '/api/health',
  );
  assert.equal(res.status, 500);
  assert.deepEqual(res.body, { error: 'Server error' });
  expectResponse(operations, 'GET /api/health', { status: res.status, data: res.body });
});

test('an unknown /api path answers 404 in the shared error shape', async () => {
  const res = await get(
    fakePool(async () => ({ rows: [] })),
    '/api/missing',
  );
  assert.deepEqual(res, { status: 404, body: { error: 'API not found' } });
});

test('a malformed JSON body answers 400 in the shared error shape', async () => {
  const init = { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{' };
  const res = await get(
    fakePool(async () => ({ rows: [] })),
    '/api/health',
    init,
  );
  assert.deepEqual(res, {
    status: 400,
    body: { error: 'Request body is not valid JSON' },
  });
});
