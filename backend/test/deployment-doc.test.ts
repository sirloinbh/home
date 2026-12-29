import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';

import { USER_LIMIT } from '../src/standard/auth.js';
import { API_LIMIT_PER_MINUTE } from '../src/standard/rate-limit.js';

// docs/deployment.md is what someone follows when the server is set up or in trouble, so it has to match the code (#51).

const root = join(import.meta.dirname, '../..');
const read = (path: string) => readFileSync(join(root, path), 'utf8');
const doc = read('docs/deployment.md');

test('every setting of .env.example is in the table of server settings', () => {
  const table = doc.split('## Server `.env` keys')[1]!.split('\n## ')[0]!;
  // compose.yaml sets these on the server; .env.example has them for a local start.
  const setByCompose = ['DATABASE_URL', 'PORT'];
  const names = [...read('.env.example').matchAll(/^([A-Z][A-Z0-9_]*)=/gm)].map(
    ([, name]) => name!,
  );
  assert.ok(names.length > 10);
  const missing = names.filter(
    (name) => !setByCompose.includes(name) && !table.includes(`\`${name}\``),
  );
  assert.deepEqual(missing, []);
});

test('the request limits are the ones of the code', () => {
  // Prettier pads the cells of a table.
  const section = doc.split('## 4-2. API rate limiting')[1]!.split('\n## ')[0]!.replace(/ +/g, ' ');
  assert.ok(section.includes(`| ${API_LIMIT_PER_MINUTE} requests a minute on \`/api\``));
  assert.ok(section.includes(`| ${USER_LIMIT.max} requests a minute | Signed-in user |`));
  assert.equal(USER_LIMIT.windowMs, 60_000);
});

test('every file of this repo that the document names exists (#62)', () => {
  // A path in another repository is a link, so links are taken out first.
  const own = doc.replace(/\]\(https?:[^)]*\)/g, ']');
  const paths = [
    ...own.matchAll(
      /(?<![\w./-])(?:\/opt\/home\/|\.\/)?((?:backend|deploy|docs|frontend|infrastructure|scripts|tools)\/[\w./-]*\w)/g,
    ),
  ].map(([, path]) => path!);
  assert.ok(paths.includes('deploy/remote-deploy.sh'));
  const missing = [...new Set(paths)].filter((path) => !existsSync(join(root, path)));
  assert.deepEqual(missing, []);
  assert.match(own, /deploy\/remote-deploy\.sh rollback/);
});
