import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { Client, Pool } from 'pg';

import { crossUserProblems, type UserDataClient } from '../src/standard/user-data.js';

const sql = readFileSync(
  join(import.meta.dirname, '../../database/migrations/005_assistant.sql'),
  'utf8',
);

/** One valid row per table: the columns besides user_id, and their values as SQL. */
const rows: Record<string, [columns: string, values: string]> = {
  assistant_rules: ['kind, config', `'limits', '{}'`],
  planned_blocks: ['kind, title, starts_at, minutes', `'study', 'Chapter 3', now(), 60`],
  app_items_cache: [
    'app, window_from, window_to, items',
    `'study-log', '2026-12-29', '2027-01-11', '[]'`,
  ],
  reports: ['period, start_date, end_date, data', `'day', '2026-12-29', '2026-12-29', '{}'`],
  notification_settings: ['kind, channels', `'reminder', '{web-push}'`],
  notification_channels: ['channel', `'web-push'`],
  notification_log: ['dedupe_key, kind, channel', `'reminder:1:30', 'reminder', 'web-push'`],
};

const insert = (table: string) => async (db: UserDataClient, userId: string) => {
  const [columns, values] = rows[table]!;
  const result = await db.query(
    `INSERT INTO ${table} (user_id, ${columns}) VALUES ($1, ${values}) RETURNING id`,
    [userId],
  );
  return result.rows[0]?.['id'];
};

test('the assistant tables', { skip: !process.env['TEST_DATABASE_URL'] }, async (t) => {
  const suffix = `${process.pid}_${randomBytes(4).toString('hex')}`;
  const name = `assistant_test_${suffix}`;
  const role = `assistant_role_${suffix}`;
  const url = new URL(process.env['TEST_DATABASE_URL'] ?? '');
  url.pathname = '/postgres';
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  url.pathname = `/${name}`;
  const owner = new Client({ connectionString: url.toString() });
  await owner.connect();
  // Row-level security never applies to a superuser, so the checks run as a plain login role.
  await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD 'pw' NOSUPERUSER NOBYPASSRLS`);
  url.username = role;
  url.password = 'pw';
  const pool = new Pool({ connectionString: url.toString() });
  t.after(async () => {
    await pool.end();
    await owner.end();
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  });

  await t.test('the migration runs twice', async () => {
    await owner.query(sql);
    await owner.query(sql);
    const found = await owner.query<{ relname: string }>(
      `SELECT relname FROM pg_class WHERE relkind = 'r' AND relnamespace = 'public'::regnamespace
       AND relrowsecurity AND relforcerowsecurity ORDER BY relname`,
    );
    assert.deepEqual(
      found.rows.map((row) => row.relname),
      Object.keys(rows).sort(),
    );
    await owner.query(`GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role}`);
  });

  for (const table of Object.keys(rows)) {
    await t.test(`one user cannot reach another user's rows in ${table}`, async () => {
      const problems = await crossUserProblems(pool, {
        table,
        insert: insert(table),
        userA: 'user-a',
        userB: 'user-b',
      });
      assert.deepEqual(problems, []);
    });
  }

  await t.test('a block cannot use another user’s rule, and outlives its own rule', async () => {
    const rule = await owner.query<{ id: string }>(
      `INSERT INTO assistant_rules (user_id, kind, config) VALUES ('user-c', 'weekly_target', '{}') RETURNING id`,
    );
    const ruleId = rule.rows[0]!.id;
    const block = (userId: string) =>
      owner.query(
        `INSERT INTO planned_blocks (user_id, kind, title, starts_at, minutes, rule_id)
         VALUES ($1, 'workout', 'Workout', now(), 60, $2)`,
        [userId, ruleId],
      );
    await assert.rejects(block('user-d'), /foreign key/);
    await block('user-c');
    await owner.query('DELETE FROM assistant_rules WHERE id = $1', [ruleId]);
    const left = await owner.query(
      `SELECT user_id, rule_id FROM planned_blocks WHERE user_id = 'user-c'`,
    );
    assert.deepEqual(left.rows, [{ user_id: 'user-c', rule_id: null }]);
  });
});
