import { randomBytes } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';

import { Client, Pool } from 'pg';

/** Skip a database test when CI or the developer gave no test server. */
export const withoutDb = { skip: !process.env['TEST_DATABASE_URL'] };

export const migrationSql = (name: string) =>
  readFileSync(join(import.meta.dirname, '../../database/migrations', name), 'utf8');

/**
 * A database of its own on the test server, dropped after the test. `owner` is the connection of TEST_DATABASE_URL (it
 * applies migrations), `pool` logs in as a plain role: row-level security never applies to a superuser, so checks of
 * one user against another must use `pool`. Call `grant()` after creating tables.
 */
export async function scratchDb(t: { after: (fn: () => Promise<void>) => void }) {
  const suffix = `${process.pid}_${randomBytes(4).toString('hex')}`;
  const name = `home_scratch_${suffix}`;
  const role = `home_role_${suffix}`;
  const url = new URL(process.env['TEST_DATABASE_URL'] ?? '');
  url.pathname = '/postgres';
  const admin = new Client({ connectionString: url.toString() });
  await admin.connect();
  await admin.query(`CREATE DATABASE ${name}`);
  url.pathname = `/${name}`;
  const owner = new Client({ connectionString: url.toString() });
  await owner.connect();
  await owner.query(`CREATE ROLE ${role} LOGIN PASSWORD 'pw' NOSUPERUSER NOBYPASSRLS`);
  url.username = role;
  url.password = 'pw';
  const pool = new Pool({ connectionString: url.toString() });
  t.after(async () => {
    await pool.end();
    await owner.end();
    // `end` can resolve before the server has closed the connections. Dropping the database then would end them with an
    // error that no test is waiting for, so give them up to a second.
    for (let tries = 0; tries < 50; tries += 1) {
      const open = await admin.query('SELECT 1 FROM pg_stat_activity WHERE datname = $1', [name]);
      if (open.rows.length === 0) break;
      await sleep(20);
    }
    await admin.query(`DROP DATABASE IF EXISTS ${name} WITH (FORCE)`);
    await admin.query(`DROP ROLE IF EXISTS ${role}`);
    await admin.end();
  });
  const grant = () => owner.query(`GRANT ALL ON ALL TABLES IN SCHEMA public TO ${role}`);
  return { owner, pool, grant };
}
