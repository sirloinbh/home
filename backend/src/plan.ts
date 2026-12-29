import { createHash } from 'node:crypto';

import { z } from 'zod';

import type { AiService } from './ai-service.js';
import type { Plan, PlanAnswer, PlanBlock, PlanConflict } from './contract.js';
import type { Notification } from './notifier.js';
import {
  addDays,
  mondayOf,
  type PlannedBlock,
  planWindow,
  type ProposedBlock,
  seoulDay,
} from './planner.js';
import { RULE_COLUMNS, toRule } from './routes/rules.js';
import { readSchedule } from './schedule.js';
import { type JobLog, type JobQueue, logJob } from './standard/jobs.js';
import { type UserDataPool, withUser } from './standard/user-data.js';

// #34 Makes the plan and keeps it in planned_blocks: reads the apps and the rules, runs the planner, and stores its
// proposals. Rows that are still right are not touched, so a second run changes nothing. Every query names the user.

/** The plan covers the 7 days from tomorrow: today is already under way. */
const PLAN_DAYS = 7;
/** An event this many days after the window can need preparation inside it (`daysBefore` is at most 14). */
const PREPARE_DAYS = 14;

type StoredBlock = PlannedBlock & { id: number };

export const BLOCK_COLUMNS = 'id, kind, title, starts_at, minutes, rule_id, app, item_id, status';
export const toBlock = (row: Record<string, unknown>) =>
  ({
    id: row['id'],
    kind: row['kind'],
    title: row['title'],
    start: row['starts_at'],
    minutes: row['minutes'],
    ruleId: row['rule_id'],
    app: row['app'],
    itemId: row['item_id'],
    status: row['status'],
  }) as StoredBlock;

const sameBlock = (block: ProposedBlock) =>
  JSON.stringify([
    block.kind,
    block.title,
    +block.start,
    block.minutes,
    block.ruleId,
    block.app,
    block.itemId,
  ]);

const shown = (blocks: StoredBlock[], now: Date): PlanBlock[] =>
  blocks
    .filter(
      (block): block is StoredBlock & { status: PlanBlock['status'] } =>
        (block.status === 'proposed' && block.start > now) ||
        (block.status === 'confirmed' && seoulDay(block.start) >= seoulDay(now)),
    )
    .sort((a, b) => +a.start - +b.start || a.id - b.id)
    .map(({ id, kind, title, start, minutes, app, itemId, status }) => ({
      id,
      kind,
      title,
      start: start.toISOString(),
      minutes,
      app,
      itemId,
      status,
    }));

export async function makePlan(options: {
  pool: UserDataPool;
  service: AiService | undefined;
  userId: string;
  now?: Date;
  log?: JobLog;
}): Promise<Plan> {
  const { pool, service, userId, now = new Date(), log } = options;
  const from = addDays(seoulDay(now), 1);
  const to = addDays(from, PLAN_DAYS - 1);
  // The day before Monday too: "not on two days in a row" looks back over the week's edge.
  const earliest = addDays(mondayOf(from), -1);
  const schedule = await readSchedule({
    pool,
    service,
    userId,
    range: { from: earliest, to: addDays(to, PREPARE_DAYS) },
    log,
  });
  // With an old or missing answer the plan would jump about: work an app already holds would be proposed again.
  const current =
    schedule.connected &&
    schedule.apps.every(({ status }) => status === 'fresh' || status === 'not_connected');

  return withUser(pool, userId, async (db) => {
    // One plan of a user at a time, or two open screens would each store the same proposals.
    await db.query('SELECT pg_advisory_xact_lock(hashtextextended($1, 34))', [userId]);
    const { rows } = await db.query(
      `SELECT ${BLOCK_COLUMNS} FROM planned_blocks
       WHERE user_id = $1 AND starts_at >= $2::date::timestamp AT TIME ZONE 'Asia/Seoul'`,
      [userId, earliest],
    );
    const stored = rows.map(toBlock);
    if (!current) return { current, blocks: shown(stored, now), conflicts: [] };

    const rules = await db.query(
      `SELECT ${RULE_COLUMNS} FROM assistant_rules WHERE user_id = $1 AND enabled`,
      [userId],
    );
    const { proposals, conflicts } = planWindow({
      from,
      to,
      busy: [],
      items: schedule.items,
      blocks: stored,
      rules: rules.rows.map(toRule),
      now,
    });

    const wanted = new Map(proposals.map((block) => [sameBlock(block), block]));
    const kept: StoredBlock[] = [];
    const old: number[] = [];
    for (const block of stored) {
      const replaceable = block.status === 'proposed' && seoulDay(block.start) >= from;
      if (!replaceable || wanted.delete(sameBlock(block))) kept.push(block);
      else old.push(block.id);
    }
    if (old.length > 0)
      await db.query(
        `DELETE FROM planned_blocks WHERE user_id = $1 AND id = ANY($2) AND status = 'proposed'`,
        [userId, old],
      );
    for (const block of wanted.values()) {
      const added = await db.query(
        `INSERT INTO planned_blocks (user_id, kind, title, starts_at, minutes, rule_id, app, item_id)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
        [
          userId,
          block.kind,
          block.title,
          block.start,
          block.minutes,
          block.ruleId,
          block.app,
          block.itemId,
        ],
      );
      kept.push({ ...block, id: added.rows[0]?.['id'] as number, status: 'proposed' });
    }
    return { current, blocks: shown(kept, now), conflicts };
  });
}

/** Confirms or declines the user's blocks; returns how many changed (one planned again since then is gone). */
export async function answerBlocks(
  pool: UserDataPool,
  userId: string,
  { ids, status }: PlanAnswer,
): Promise<number> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(
      `UPDATE planned_blocks SET status = $3, updated_at = now()
       WHERE user_id = $1 AND id = ANY($2)
         AND (status = 'proposed' OR (status = 'confirmed' AND $3 = 'declined'))
       RETURNING id`,
      [userId, ids, status],
    ),
  );
  return rows.length;
}

const SCHEDULE_URL = '/schedule';
const count = (number: number, word: string) => `${number} ${word}${number === 1 ? '' : 's'}`;

/** What the owner should look at. The slot changes only with new proposals or other conflicts, so each is sent once. */
export function planNotifications({ blocks, conflicts }: Plan): Notification[] {
  const proposed = blocks.filter(({ status }) => status === 'proposed');
  const notifications: Notification[] = [];
  if (proposed.length > 0)
    notifications.push({
      kind: 'proposal',
      ref: 'plan',
      slot: String(Math.max(...proposed.map(({ id }) => id))),
      title: `${count(proposed.length, 'proposal')} for your schedule`,
      body: 'Open the schedule to confirm or decline.',
      url: SCHEDULE_URL,
    });
  if (conflicts.length > 0)
    notifications.push({
      kind: 'conflict',
      ref: 'plan',
      slot: createHash('sha256').update(JSON.stringify(conflicts)).digest('hex').slice(0, 16),
      title: `${count(conflicts.length, 'conflict')} in your schedule`,
      body: conflictText(conflicts[0]),
      url: SCHEDULE_URL,
    });
  return notifications;
}

const conflictText = (conflict: PlanConflict) =>
  conflict.kind === 'overlap'
    ? `${conflict.titles.join(' and ')} are at the same time.`
    : `There is no room for ${conflict.title}.`;

export const PLAN_QUEUE = 'plan';
const inputSchema = z.object({ userId: z.string().optional() });

/** Every night for the owner, and after a rule change for the user who made it (that user is looking: no push). */
export function planQueue(options: {
  pool: UserDataPool;
  service: AiService | undefined;
  ownerUserId: string | undefined;
  notify: ((userId: string, notification: Notification) => Promise<unknown>) | undefined;
  now?: () => Date;
  log?: JobLog;
}): JobQueue {
  const { pool, service, ownerUserId, notify, now = () => new Date(), log = logJob } = options;
  return {
    name: PLAN_QUEUE,
    // One waiting job per user.
    policy: 'short',
    schedule: '0 21 * * *',
    expireInSeconds: 180,
    handler: async (input) => {
      const { userId } = inputSchema.parse(input);
      const planned = userId ?? ownerUserId;
      if (!service || !planned) {
        log({ event: 'plan_skipped', reason: service ? 'no owner' : 'no service' });
        return { planned: false };
      }
      const plan = await makePlan({ pool, service, userId: planned, now: now(), log });
      if (!plan.current) throw new Error('An app did not answer, so the plan was not made');
      if (!userId && notify)
        for (const notification of planNotifications(plan)) await notify(planned, notification);
      return { planned: true, blocks: plan.blocks.length, conflicts: plan.conflicts.length };
    },
  };
}
