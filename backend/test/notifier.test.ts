import assert from 'node:assert/strict';
import test from 'node:test';

import { PgBoss } from 'pg-boss';

import type { NotificationKind } from '../src/contract.js';
import { readSettings, saveSetting } from '../src/notification-settings.js';
import {
  type Channel,
  createNotifier,
  type Notification,
  quietUntil,
  webPushChannel,
} from '../src/notifier.js';
import { jobBossOptions, NonRetryable, startJobs } from '../src/standard/jobs.js';
import { saveSubscription } from '../src/standard/web-push.js';
import { migrationSql, scratchDb, withoutDb } from './scratch-db.js';

const at = (time: string) => new Date(`2026-12-29T${time}:00+09:00`);
const DAY = at('12:00');
const NIGHT = at('23:30');
const MORNING = new Date('2026-12-30T07:00:00+09:00');

test('quiet hours run from 23:00 to 07:00 in Seoul', () => {
  assert.equal(quietUntil(at('07:00')), null);
  assert.equal(quietUntil(at('22:59')), null);
  assert.deepEqual(quietUntil(at('23:00')), MORNING);
  assert.deepEqual(quietUntil(new Date('2026-12-30T06:59:00+09:00')), MORNING);
  assert.deepEqual(
    quietUntil(new Date('2026-12-31T23:30:00+09:00')),
    new Date('2027-01-01T07:00:00+09:00'),
  );
});

const notification = (ref: string, kind: NotificationKind = 'reminder'): Notification => ({
  kind,
  ref,
  slot: '30m',
  title: 'Workout in 30 minutes',
  body: '60 minutes',
  url: '/',
});

test('the notifier', withoutDb, async (t) => {
  const { owner, pool, grant } = await scratchDb(t);
  await owner.query(migrationSql('003_push.sql'));
  await owner.query(migrationSql('004_push_owner.sql'));
  await owner.query(migrationSql('005_assistant.sql'));
  await grant();

  /** A notifier over fake channels; queued jobs are kept in `jobs` and run by the test. */
  const setUp = (channels: Channel[], now = DAY) => {
    const clock = { now };
    const jobs: { input: object; startAfter?: unknown; key?: string }[] = [];
    const notifier = createNotifier({
      pool,
      channels,
      now: () => clock.now,
      enqueue: async (name, input, options = {}) => {
        assert.equal(name, notifier.queue.name);
        jobs.push({ input, ...options });
        return 'job';
      },
    });
    const run = (input: object) =>
      notifier.queue.handler(input, { id: '1', queue: 'x', attempt: 1, requestId: null });
    return { clock, jobs, notifier, run };
  };
  const channel = (name: Channel['name'], answers: ('sent' | 'no-target' | Error)[] = []) => {
    const sent: string[] = [];
    const send: Channel['send'] = async (_userId, message) => {
      const answer = answers.shift() ?? 'sent';
      if (answer instanceof Error) throw answer;
      if (answer === 'sent') sent.push(message.title);
      return answer;
    };
    return { name, send, sent };
  };
  const logOf = async (ref: string) =>
    (
      await owner.query<{ channel: string; status: string }>(
        `SELECT channel, status FROM notification_log WHERE dedupe_key LIKE $1 ORDER BY channel`,
        [`%:${ref}:%`],
      )
    ).rows;

  await t.test('a job that runs twice sends once, and asking again queues nothing', async () => {
    const push = channel('web-push');
    const { jobs, notifier, run } = setUp([push]);
    assert.deepEqual(await notifier.notify('u', notification('twice')), ['web-push']);
    assert.equal(jobs[0]?.startAfter, undefined);
    assert.equal(await run(jobs[0]!.input), 'sent');
    assert.equal(await run(jobs[0]!.input), 'already sent');
    assert.deepEqual(await notifier.notify('u', notification('twice')), []);
    assert.equal(push.sent.length, 1);
    assert.deepEqual(await logOf('twice'), [{ channel: 'web-push', status: 'sent' }]);
    // The same reference for another user is another notification.
    assert.deepEqual(await notifier.notify('v', notification('twice')), ['web-push']);
  });

  await t.test('two runs at the same time send once', async () => {
    let release = () => {};
    const gate = new Promise<void>((resolve) => (release = resolve));
    let sends = 0;
    const slow: Channel = {
      name: 'web-push',
      send: async () => {
        sends += 1;
        await gate;
        return 'sent';
      },
    };
    const { jobs, notifier, run } = setUp([slow]);
    await notifier.notify('u', notification('race'));
    const first = run(jobs[0]!.input);
    while (sends === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    await assert.rejects(run(jobs[0]!.input), /Another run/);
    release();
    assert.equal(await first, 'sent');
    assert.equal(sends, 1);
    // A run that died halfway is taken over once its claim is old.
    await owner.query(
      `UPDATE notification_log SET status = 'pending', updated_at = now() - interval '3 minutes' WHERE dedupe_key LIKE '%:race:%'`,
    );
    assert.equal(await run(jobs[0]!.input), 'sent');
  });

  await t.test('quiet hours hold everything but urgent until 07:00', async () => {
    const push = channel('web-push');
    const { clock, jobs, notifier, run } = setUp([push], NIGHT);
    await notifier.notify('u', notification('night'));
    await notifier.notify('u', notification('night', 'urgent'));
    assert.deepEqual(
      jobs.map((job) => job.startAfter),
      [MORNING, undefined],
    );
    // A job that starts late is held again; the urgent one goes out.
    assert.equal(await run(jobs[0]!.input), 'held');
    assert.deepEqual(jobs[2], jobs[0]);
    assert.equal(await run(jobs[1]!.input), 'sent');
    assert.equal(push.sent.length, 1);
    clock.now = MORNING;
    assert.equal(await run(jobs[2]!.input), 'sent');
    assert.equal(push.sent.length, 2);
  });

  await t.test(
    'a failing channel does not hold up the other one, and is sent on a retry',
    async () => {
      await saveSetting(pool, 'u', 'conflict', {
        channels: ['web-push', 'telegram'],
        leadMinutes: [],
        eveningBefore: false,
      });
      const telegram = channel('telegram', [new Error('bot is down')]);
      const push = channel('web-push');
      const { jobs, notifier, run } = setUp([telegram, push]);
      await notifier.notify('u', notification('two', 'conflict'));
      assert.equal(jobs.length, 2);
      const results = await Promise.allSettled(jobs.map((job) => run(job.input)));
      assert.deepEqual(
        results.map((result) => result.status),
        ['rejected', 'fulfilled'],
      );
      assert.deepEqual(await logOf('two'), [
        { channel: 'telegram', status: 'failed' },
        { channel: 'web-push', status: 'sent' },
      ]);
      assert.deepEqual(await notifier.notify('u', notification('two', 'conflict')), ['telegram']);
      assert.equal(await run(jobs[0]!.input), 'sent');
      assert.deepEqual([telegram.sent.length, push.sent.length], [1, 1]);
    },
  );

  await t.test('the settings decide, also while a notification waits', async () => {
    const off = { channels: [], leadMinutes: [], eveningBefore: false };
    const push = channel('web-push');
    const { jobs, notifier, run } = setUp([push]);
    await notifier.notify('w', notification('off'));
    await saveSetting(pool, 'w', 'reminder', off);
    assert.equal(await run(jobs[0]!.input), 'skipped');
    assert.deepEqual(await notifier.notify('w', notification('off')), []);
    assert.equal(push.sent.length, 0);
    const kinds = await readSettings(pool, 'w');
    assert.equal(kinds.length, 5);
    assert.deepEqual(kinds[0], { kind: 'reminder', ...off });
    assert.deepEqual(kinds[4]?.channels, ['web-push']);
    await assert.rejects(setUp([]).run(jobs[0]!.input), NonRetryable);
  });

  await t.test('Web Push: no device is not an error and can be sent later', async () => {
    let answer: () => Promise<void> = async () => undefined;
    const { jobs, notifier, run } = setUp([webPushChannel(pool, () => answer())]);
    const queue = () => notifier.notify('p', notification('device'));
    await queue();
    assert.equal(await run(jobs[0]!.input), 'skipped');
    assert.deepEqual(await logOf('device'), [{ channel: 'web-push', status: 'skipped' }]);
    await saveSubscription(pool, 'p', {
      endpoint: 'https://fcm.googleapis.com/x',
      keys: { p256dh: 'p', auth: 'a' },
    });
    answer = async () => {
      throw Object.assign(new Error('refused'), { statusCode: 500 });
    };
    await assert.rejects(run(jobs[0]!.input), /No device received/);
    answer = async () => undefined;
    assert.deepEqual(await queue(), ['web-push']);
    assert.equal(await run(jobs[1]!.input), 'sent');
    // The push service says that the device is gone: it is removed, and there is nothing left to send to.
    answer = async () => {
      throw Object.assign(new Error('gone'), { statusCode: 410 });
    };
    await notifier.notify('p', notification('gone'));
    assert.equal(await run(jobs[2]!.input), 'skipped');
    const devices = await owner.query(`SELECT 1 FROM push_subscriptions WHERE user_id = 'p'`);
    assert.equal(devices.rows.length, 0);
  });

  await t.test('the log holds no text', async () => {
    const { rows } = await owner.query('SELECT * FROM notification_log');
    assert.ok(rows.length > 0);
    assert.equal(/Workout|60 minutes|googleapis/.test(JSON.stringify(rows)), false);
  });

  await t.test('through pg-boss: one waiting job per notification, delivered once', async () => {
    const push = channel('web-push');
    const url = new URL(process.env['TEST_DATABASE_URL'] ?? '');
    const { rows } = await owner.query<{ name: string }>('SELECT current_database() AS name');
    url.pathname = `/${rows[0]!.name}`;
    let send: Parameters<typeof createNotifier>[0]['enqueue'] = async () => null;
    const notifier = createNotifier({
      pool,
      channels: [push],
      now: () => DAY,
      enqueue: (...job) => send(...job),
    });
    const jobs = await startJobs(new PgBoss(jobBossOptions(url.toString())), [notifier.queue], {
      mode: 'all',
      log: () => undefined,
    });
    try {
      send = jobs.send;
      await Promise.all([1, 2, 3].map(() => notifier.notify('b', notification('boss'))));
      for (let i = 0; i < 100 && push.sent.length === 0; i += 1)
        await new Promise((resolve) => setTimeout(resolve, 100));
      await new Promise((resolve) => setTimeout(resolve, 1000));
      assert.equal(push.sent.length, 1);
    } finally {
      await jobs.stop();
    }
  });
});
