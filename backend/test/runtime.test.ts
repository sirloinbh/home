import assert from 'node:assert/strict';
import test from 'node:test';

import express from 'express';

import { backgroundJobs, shutdownOnce } from '../src/runtime.js';
import type { Jobs } from '../src/standard/jobs.js';
import { withApi } from './standard/api.js';

// #61 The start, the retries and the shutdown of the background jobs, with a stand-in for pg-boss.

/** Bosses are numbered in the order they are made; `stopped` names the ones that were stopped. */
function fakeBosses() {
  const stopped: number[] = [];
  let made = 0;
  const createBoss = () => {
    made += 1;
    const number = made;
    return { number, stop: async () => void stopped.push(number) };
  };
  return { createBoss, stopped, made: () => made };
}
type Boss = ReturnType<ReturnType<typeof fakeBosses>['createBoss']>;

/** Jobs that run on a boss; `boss` answers the status view with nothing in it. */
const runningJobs = (stop: () => Promise<void>) =>
  ({
    stop,
    boss: { getQueues: async () => [], getSchedules: async () => [], findJobs: async () => [] },
  }) as unknown as Jobs;

const collect = () => {
  const lines: Record<string, unknown>[] = [];
  return { lines, log: (line: Record<string, unknown>) => void lines.push(line) };
};

async function statusOf(jobs: ReturnType<typeof backgroundJobs>) {
  const app = express().get('/status', jobs.status);
  let answer: { status: number; error: unknown } | undefined;
  await withApi(app, async (call) => {
    const { status, data } = await call('/status');
    answer = { status, error: data['error'] };
  });
  return answer;
}

/** Waits until `check` holds, without a fixed pause. */
async function until(check: () => boolean) {
  for (let tries = 0; tries < 1000 && !check(); tries += 1)
    await new Promise((resolve) => setImmediate(resolve));
  assert.ok(check(), 'it never came to this');
}

test('off: nothing starts, and the status says so', async () => {
  const jobs = backgroundJobs('off');
  await jobs.start(
    () => assert.fail('no boss is made'),
    async () => assert.fail('nothing opens'),
  );
  assert.deepEqual(await statusOf(jobs), {
    status: 503,
    error: 'Background jobs are off on this server',
  });
  await jobs.stop();
});

test('a start that fails once is tried again with a new boss, and then runs', async () => {
  const { createBoss, stopped, made } = fakeBosses();
  const { lines, log } = collect();
  const events: string[] = [];
  const jobs = backgroundJobs('all', log, [1, 1]);
  assert.deepEqual(await statusOf(jobs), {
    status: 503,
    error: 'Background jobs are still starting',
  });
  await jobs.start(
    createBoss,
    async (boss: Boss) => {
      if (boss.number === 1) throw new Error('the database is not up');
      return runningJobs(async () => void events.push('jobs stopped'));
    },
    async () => void events.push('after start'),
  );
  assert.equal(jobs.state(), 'running');
  assert.equal(made(), 2);
  assert.deepEqual(stopped, [1], 'the failed boss does not live on');
  assert.deepEqual(lines, [
    {
      level: 'error',
      event: 'jobs_start_failed',
      attempt: 1,
      retryInSeconds: 0.001,
      message: 'the database is not up',
    },
  ]);
  assert.equal((await statusOf(jobs))?.status, 200);
  await jobs.stop();
  assert.deepEqual(events, ['after start', 'jobs stopped']);
});

test('when every attempt fails the jobs stay off, and the status says so', async () => {
  const { stopped, made, createBoss } = fakeBosses();
  const { lines, log } = collect();
  const jobs = backgroundJobs('all', log, [1, 1]);
  await jobs.start(createBoss, async () => Promise.reject(new Error('no')));
  assert.equal(made(), 3);
  assert.deepEqual(stopped, [1, 2, 3]);
  assert.deepEqual(
    lines.map(({ attempt, final }) => [attempt, final]),
    [
      [1, undefined],
      [2, undefined],
      [3, true],
    ],
  );
  assert.deepEqual(await statusOf(jobs), {
    status: 503,
    error: 'Background jobs failed to start; see the server log',
  });
  await jobs.stop();
});

test('a boss that cannot be made or stopped is a failed attempt, not a crash', async () => {
  const { lines, log } = collect();
  const jobs = backgroundJobs('all', log, []);
  await jobs.start(
    () => ({ stop: async () => Promise.reject(new Error('it hangs')) }),
    async () => Promise.reject(new Error('no')),
  );
  assert.deepEqual(
    lines.map(({ event, message }) => [event, message]),
    [
      ['jobs_start_failed', 'no'],
      ['jobs_stop_failed', 'it hangs'],
    ],
  );
  const other = backgroundJobs('all', log, []);
  await other.start(
    () => {
      throw new Error('a bad connection string');
    },
    async () => assert.fail('there is no boss to open'),
  );
  assert.equal(other.state(), 'failed');
});

test('a stop during the pause ends the retries at once', async () => {
  const { createBoss, made } = fakeBosses();
  const { log } = collect();
  // An hour: the test only ends if the stop cuts the pause short.
  const jobs = backgroundJobs('all', log, [3_600_000]);
  const started = jobs.start(createBoss, async () => Promise.reject(new Error('no')));
  await until(() => jobs.state() === 'retrying');
  assert.deepEqual(await statusOf(jobs), {
    status: 503,
    error: 'Background jobs failed to start and will try again; see the server log',
  });
  await jobs.stop();
  await started;
  assert.equal(made(), 1);
  assert.equal(jobs.state(), 'failed');
});

test('a stop during a start waits for it, then stops the jobs that came up', async () => {
  const { createBoss } = fakeBosses();
  const events: string[] = [];
  const jobs = backgroundJobs('all', collect().log, [1]);
  let open: (jobs: Jobs) => void = () => assert.fail('the start has not begun');
  const started = jobs.start(
    createBoss,
    () => new Promise<Jobs>((resolve) => (open = resolve)),
    async () => void events.push('after start'),
  );
  const stopped = jobs.stop().then(() => events.push('stop is done'));
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(events.length, 0, 'it waits for the start');
  open(runningJobs(async () => void events.push('jobs stopped')));
  await Promise.all([started, stopped]);
  assert.deepEqual(events, ['jobs stopped', 'stop is done'], 'and nothing is sent first');
});

test('a second signal does nothing, and a failing stop still closes the pool', async () => {
  const { lines, log } = collect();
  const events: string[] = [];
  const shutdown = shutdownOnce(
    { close: (done) => (events.push('server'), setImmediate(done)) },
    {
      stop: async () => {
        events.push('jobs');
        throw new Error('it hangs');
      },
    },
    { end: async () => void events.push('pool') },
    log,
  );
  await Promise.all([shutdown(), shutdown()]);
  await shutdown();
  assert.deepEqual(events, ['server', 'jobs', 'pool']);
  assert.deepEqual(lines, [{ level: 'error', event: 'shutdown_failed', message: 'it hangs' }]);
});
