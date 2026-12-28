import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { Client } from 'pg';

import { ownerPush } from '../src/push-owner.js';

test('without OWNER_USER_ID the jobs get no push channel, and one line says why', () => {
  const lines: unknown[] = [];
  const log = (line: unknown) => void lines.push(line);
  assert.equal(ownerPush({ send: 1 }, undefined, log), undefined);
  assert.equal(lines.length, 1);
  assert.equal(ownerPush(undefined, 'owner-1', log), undefined);
  assert.deepEqual(ownerPush({ send: 1 }, ' owner-1 ', log), { send: 1, ownerUserId: 'owner-1' });
  assert.equal(lines.length, 1);
});

const sql = (name: string) =>
  readFileSync(join(import.meta.dirname, '../../database/migrations', name), 'utf8');

test(
  'the owner migration runs on an empty table, and stops on rows that have no owner',
  { skip: !process.env['TEST_DATABASE_URL'] },
  async (t) => {
    const url = new URL(process.env['TEST_DATABASE_URL'] ?? '');
    url.pathname = '/postgres';
    const admin = new Client({ connectionString: url.toString() });
    await admin.connect();
    const name = `push_owner_test_${process.pid}_${randomBytes(4).toString('hex')}`;
    await admin.query(`CREATE DATABASE ${name}`);
    url.pathname = `/${name}`;
    const db = new Client({ connectionString: url.toString() });
    await db.connect();
    t.after(async () => {
      await db.end();
      await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
      await admin.end();
    });
    const migrate = async () => {
      await db.query('BEGIN');
      try {
        await db.query(sql('004_push_owner.sql'));
        await db.query('COMMIT');
      } catch (error) {
        await db.query('ROLLBACK');
        throw error;
      }
    };
    const reset = () =>
      db.query(`DROP TABLE IF EXISTS push_subscriptions, review_pushes; ${sql('003_push.sql')}`);
    const addRow = () =>
      db.query(
        "INSERT INTO push_subscriptions (endpoint, p256dh, auth) VALUES ('https://fcm.googleapis.com/x', 'p', 'a')",
      );

    await reset();
    await migrate();

    await reset();
    await addRow();
    await assert.rejects(migrate(), /rows without an owner/);
    const columns = await db.query(
      "SELECT 1 FROM information_schema.columns WHERE table_name = 'push_subscriptions' AND column_name = 'user_id'",
    );
    assert.equal(columns.rowCount, 0);

    await db.query("SELECT set_config('app.owner_id', 'owner-1', false)");
    await migrate();
    const rows = await db.query('SELECT user_id FROM push_subscriptions');
    assert.deepEqual(rows.rows, [{ user_id: 'owner-1' }]);
  },
);
