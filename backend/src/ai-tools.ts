import { z } from 'zod/v4';

import type { AiService } from './ai-service.js';
import { type Plan, planAnswerSchema, type PlanBlock } from './contract.js';
import { answerBlocksIn, listBlocks, moveBlock, readForPlan, storePlan } from './plan.js';
import { defineTool } from './standard/tools.js';
import type { UserDataClient, UserDataPool } from './standard/user-data.js';

// #35 The plan as AI tools (project-standards docs/personal-assistant.md, section 5), so the owner can plan by talking.
// shared-ai asks the owner before it runs a tool with `access: 'write'`. Every tool works for the caller's own rows.

/** Seoul time, so the AI does not have to convert: `2026-12-31T19:00+09:00`. */
const seoulTime = (time: string) =>
  `${new Date(Date.parse(time) + 9 * 3_600_000).toISOString().slice(0, 16)}+09:00`;
const told = (block: PlanBlock) => ({ ...block, start: seoulTime(block.start) });
const toldPlan = (plan: Plan) => ({ ...plan, blocks: plan.blocks.map(told) });
/** For the audit row: no titles. */
const audited = ({ start, status }: PlanBlock) => ({ start, status });

export function planTools(options: {
  pool: UserDataPool;
  service: AiService | undefined;
  now?: () => Date;
}) {
  const { pool, service, now = () => new Date() } = options;
  return [
    defineTool({
      name: 'list_plan',
      description:
        "List home's own time blocks from today on: `proposed` ones wait for the owner's answer, `confirmed` ones are set. Times are Asia/Seoul. Plans that the apps already gave a time are not in this list.",
      input: z.object({}),
      access: 'read',
      action: 'read',
      entity: 'plan',
      run: async (_input, { caller }: { db: UserDataClient; caller: { owner: string } }) => ({
        result: { blocks: (await listBlocks(pool, caller.owner, now())).map(told) },
      }),
    }),
    defineTool({
      name: 'propose_plan',
      description:
        'Plan the next 7 days again from what the apps hold now. Replaces the open proposals, keeps confirmed blocks, and returns the blocks and the conflicts it could not solve. Use it after a plan in an app changed. `current: false` means an app did not answer, so nothing was planned again.',
      input: z.object({}),
      access: 'write',
      action: 'update',
      entity: 'plan',
      destructive: true,
      run: async (_input, { db, caller }: { db: UserDataClient; caller: { owner: string } }) => {
        const time = now();
        const schedule = await readForPlan({ pool, service, userId: caller.owner, now: time });
        const plan = await storePlan(db, caller.owner, schedule, time);
        return {
          result: toldPlan(plan),
          after: {
            current: plan.current,
            blocks: plan.blocks.length,
            conflicts: plan.conflicts.length,
          },
        };
      },
    }),
    defineTool({
      name: 'confirm_blocks',
      description:
        'Confirm proposed blocks by the ids from list_plan or propose_plan. First tell the owner the title and time of each one. `notConfirmed` lists ids that are no longer proposals.',
      input: planAnswerSchema.pick({ ids: true }),
      access: 'write',
      action: 'update',
      entity: 'planned_block',
      destructive: true,
      run: async ({ ids }, { db, caller }: { db: UserDataClient; caller: { owner: string } }) => {
        const confirmed = await answerBlocksIn(db, caller.owner, { ids, status: 'confirmed' });
        return {
          result: { confirmed, notConfirmed: ids.filter((id) => !confirmed.includes(id)) },
          entityId: confirmed.length === 1 ? confirmed[0] : null,
          after: { confirmed },
        };
      },
    }),
    defineTool({
      name: 'move_block',
      description:
        "Give one block (id from list_plan) a new start time and confirm it. First tell the owner the title and the new time. A block for an app's own plan stays on its day; change the day in that app. `overlaps` lists other blocks at the new time.",
      input: z.object({
        id: z.int().positive(),
        start: z.iso
          .datetime({
            offset: true,
            message: 'Enter a time with its offset, such as 2026-12-31T19:00:00+09:00',
          })
          .describe('The new start with its offset, for example 2026-12-31T19:00:00+09:00'),
      }),
      access: 'write',
      action: 'update',
      entity: 'planned_block',
      destructive: true,
      run: async (
        { id, start },
        { db, caller }: { db: UserDataClient; caller: { owner: string } },
      ) => {
        const moved = await moveBlock(db, caller.owner, { id, start: new Date(start) }, now());
        return {
          result: { block: told(moved.after), overlaps: moved.overlaps.map(told) },
          entityId: id,
          before: audited(moved.before),
          after: audited(moved.after),
        };
      },
    }),
  ];
}
