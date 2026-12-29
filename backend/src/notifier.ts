import { z } from 'zod';

import { type NotificationChannel, type NotificationKind, notificationKinds } from './contract.js';
import { readSettings } from './notification-settings.js';
import { type JobQueue, type Jobs, NonRetryable } from './standard/jobs.js';
import { type UserDataPool, withUser } from './standard/user-data.js';
import { type PushMessage, type SendPush, sendToUser } from './standard/web-push.js';

// #37 The one way home sends a notification (project-standards docs/personal-assistant.md, section 7). `notify` queues one
// job per channel, so a channel that fails is retried by pg-boss without holding up the others. `notification_log` has one
// row per notification and channel: a job that runs twice finds it `sent` and does nothing. The log never holds the text.

export type Notification = {
  kind: NotificationKind;
  /** What it is about, for example `weekly-review` or `job-hunt/interview-12`. */
  ref: string;
  /** Which one of that ref, for example the week or `30m`. */
  slot: string;
  title: string;
  body: string;
  /** A path in home. */
  url: string;
};

/** One way to reach a user. `no-target`: nothing is set up to receive it. Throws when the send failed. */
export type Channel = {
  name: NotificationChannel;
  send(userId: string, message: PushMessage): Promise<'sent' | 'no-target'>;
};

export function webPushChannel(
  pool: UserDataPool,
  send: SendPush,
  log?: (message: string) => void,
): Channel {
  return {
    name: 'web-push',
    async send(userId, message) {
      const { sent, failed } = await sendToUser(pool, userId, send, message, { log });
      if (sent > 0) return 'sent';
      if (failed > 0) throw new Error('No device received the notification');
      return 'no-target';
    },
  };
}

const HOUR_MS = 60 * 60 * 1000;
const QUIET_FROM = 23;
const QUIET_TO = 7;

/** During quiet hours (23:00 to 07:00 Asia/Seoul, which has no daylight saving time) the next 07:00, else null. */
export function quietUntil(now: Date): Date | null {
  const seoul = new Date(now.getTime() + 9 * HOUR_MS);
  const hour = seoul.getUTCHours();
  if (hour >= QUIET_TO && hour < QUIET_FROM) return null;
  const day = seoul.getUTCDate() + (hour >= QUIET_FROM ? 1 : 0);
  return new Date(Date.UTC(seoul.getUTCFullYear(), seoul.getUTCMonth(), day, QUIET_TO - 9));
}

const heldUntil = (kind: NotificationKind, now: Date) =>
  kind === 'urgent' ? null : quietUntil(now);

const NOTIFICATION_QUEUE = 'notification';
const deliverySchema = z.object({
  userId: z.string(),
  channel: z.string(),
  kind: z.enum(notificationKinds),
  key: z.string(),
  title: z.string(),
  body: z.string(),
  url: z.string(),
});
type Delivery = z.infer<typeof deliverySchema>;

/** A run that stopped halfway leaves `pending`; after this long another run may take it over. */
const CLAIM_SECONDS = 120;

/** True: this run sends it. False: it was sent. Throws while another run is sending it, so the job tries again later. */
async function claim(pool: UserDataPool, { userId, key, kind, channel }: Delivery) {
  return withUser(pool, userId, async (db) => {
    const claimed = await db.query(
      `INSERT INTO notification_log AS log (user_id, dedupe_key, kind, channel) VALUES ($1, $2, $3, $4)
       ON CONFLICT (user_id, dedupe_key, channel) DO UPDATE SET status = 'pending', updated_at = now()
         WHERE log.status IN ('failed', 'skipped')
            OR (log.status = 'pending' AND log.updated_at < now() - make_interval(secs => $5))
       RETURNING id`,
      [userId, key, kind, channel, CLAIM_SECONDS],
    );
    if (claimed.rows.length > 0) return true;
    const { rows } = await db.query(
      'SELECT status FROM notification_log WHERE user_id = $1 AND dedupe_key = $2 AND channel = $3',
      [userId, key, channel],
    );
    if (rows[0]?.['status'] === 'sent') return false;
    throw new Error('Another run is sending this notification');
  });
}

const finish = (
  pool: UserDataPool,
  { userId, key, channel }: Delivery,
  status: 'sent' | 'failed' | 'skipped',
) =>
  withUser(pool, userId, (db) =>
    db.query(
      `UPDATE notification_log SET status = $4, updated_at = now()
       WHERE user_id = $1 AND dedupe_key = $2 AND channel = $3`,
      [userId, key, channel, status],
    ),
  );

export function createNotifier(options: {
  pool: UserDataPool;
  channels: readonly Channel[];
  /** The `send` of the running jobs. */
  enqueue: Jobs['send'];
  now?: () => Date;
}) {
  const { pool, channels, enqueue, now = () => new Date() } = options;

  const queueDelivery = (delivery: Delivery) => {
    const startAfter = heldUntil(delivery.kind, now());
    return enqueue(NOTIFICATION_QUEUE, delivery, {
      key: `${delivery.userId}:${delivery.key}:${delivery.channel}`,
      ...(startAfter ? { startAfter } : {}),
    });
  };

  const channelsFor = async (userId: string, kind: NotificationKind) => {
    const setting = (await readSettings(pool, userId)).find((entry) => entry.kind === kind);
    return channels.filter(({ name }) => setting?.channels.includes(name));
  };

  /** Queues it on every channel the user chose for the kind and that has not sent it yet; returns those channels. */
  async function notify(userId: string, { kind, ref, slot, title, body, url }: Notification) {
    const key = `${kind}:${ref}:${slot}`;
    const wanted = await channelsFor(userId, kind);
    const { rows } = await withUser(pool, userId, (db) =>
      db.query(
        `SELECT channel FROM notification_log WHERE user_id = $1 AND dedupe_key = $2 AND status = 'sent'`,
        [userId, key],
      ),
    );
    const sent = new Set(rows.map((row) => row['channel']));
    const open = wanted.map(({ name }) => name).filter((name) => !sent.has(name));
    for (const channel of open)
      await queueDelivery({
        userId,
        channel,
        kind,
        key,
        title: title.slice(0, 100),
        body: body.slice(0, 300),
        url,
      });
    return open;
  }

  async function deliver(
    delivery: Delivery,
  ): Promise<'sent' | 'already sent' | 'held' | 'skipped'> {
    // A retry or a late start can fall into quiet hours, and the setting can change while a notification waits.
    if (heldUntil(delivery.kind, now())) {
      await queueDelivery(delivery);
      return 'held';
    }
    const channel = channels.find(({ name }) => name === delivery.channel);
    if (!channel) throw new NonRetryable(`The channel ${delivery.channel} is not set up`);
    if (!(await channelsFor(delivery.userId, delivery.kind)).includes(channel)) return 'skipped';
    if (!(await claim(pool, delivery))) return 'already sent';
    const { userId, key, title, body, url } = delivery;
    let result: 'sent' | 'no-target';
    try {
      result = await channel.send(userId, { title, body, url, tag: key });
    } catch (error) {
      await finish(pool, delivery, 'failed');
      throw error;
    }
    // `skipped` is not final: a device added later still gets it when the sender asks again.
    await finish(pool, delivery, result === 'sent' ? 'sent' : 'skipped');
    return result === 'sent' ? 'sent' : 'skipped';
  }

  const queue: JobQueue = {
    name: NOTIFICATION_QUEUE,
    // One waiting job per notification and channel.
    policy: 'short',
    expireInSeconds: CLAIM_SECONDS,
    handler: (input) => deliver(deliverySchema.parse(input)),
  };
  return { notify, queue };
}
