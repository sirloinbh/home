import type express from 'express';

import { type RuleInput, ruleInputSchema, type SavedRule } from '../contract.js';
import { type UserDataPool, withUser } from '../standard/user-data.js';
import { HttpError, parseId } from './shared.js';

// #33 The planning rules of the signed-in user. Every query names the user as well: the production database role is a
// superuser, which row-level security does not apply to.

export const RULE_COLUMNS = 'id, kind, config, priority, enabled';

export function toRule(row: Record<string, unknown>): SavedRule {
  return {
    id: row['id'] as number,
    rule: { ...(row['config'] as object), kind: row['kind'] } as SavedRule['rule'],
    priority: row['priority'] as number,
    enabled: row['enabled'] as boolean,
  };
}

const values = ({ rule: { kind, ...config }, priority, enabled }: RuleInput) => [
  kind,
  JSON.stringify(config),
  priority,
  enabled,
];

/** The partial unique index allows one set of limits per user. */
function limitsTaken(error: unknown): never {
  if ((error as { code?: unknown } | null)?.code === '23505')
    throw new HttpError(409, 'The limits are already set. Change that rule instead.');
  throw error;
}

export function registerRuleRoutes(
  app: express.Express,
  pool: UserDataPool,
  userOf: (req: express.Request) => string,
  /** The plan follows the rules, so it is made again after each change. */
  changed: (userId: string) => void = () => {},
) {
  app.get('/api/rules', async (req, res) => {
    const userId = userOf(req);
    const { rows } = await withUser(pool, userId, (db) =>
      db.query(`SELECT ${RULE_COLUMNS} FROM assistant_rules WHERE user_id = $1 ORDER BY id`, [
        userId,
      ]),
    );
    res.json(rows.map(toRule));
  });

  app.post('/api/rules', async (req, res) => {
    const userId = userOf(req);
    const input = ruleInputSchema.parse(req.body);
    const { rows } = await withUser(pool, userId, (db) =>
      db.query(
        `INSERT INTO assistant_rules (user_id, kind, config, priority, enabled)
         VALUES ($1, $2, $3, $4, $5) RETURNING ${RULE_COLUMNS}`,
        [userId, ...values(input)],
      ),
    ).catch(limitsTaken);
    changed(userId);
    res.status(201).json(toRule(rows[0]));
  });

  app.put('/api/rules/:id', async (req, res) => {
    const userId = userOf(req);
    const id = parseId(req.params.id, 'rule');
    const input = ruleInputSchema.parse(req.body);
    const { rows } = await withUser(pool, userId, (db) =>
      db.query(
        `UPDATE assistant_rules SET kind = $3, config = $4, priority = $5, enabled = $6, updated_at = now()
         WHERE user_id = $1 AND id = $2 RETURNING ${RULE_COLUMNS}`,
        [userId, id, ...values(input)],
      ),
    ).catch(limitsTaken);
    if (!rows[0]) throw new HttpError(404, 'Rule not found');
    changed(userId);
    res.json(toRule(rows[0]));
  });

  app.delete('/api/rules/:id', async (req, res) => {
    const userId = userOf(req);
    const id = parseId(req.params.id, 'rule');
    const { rows } = await withUser(pool, userId, (db) =>
      db.query('DELETE FROM assistant_rules WHERE user_id = $1 AND id = $2 RETURNING id', [
        userId,
        id,
      ]),
    );
    if (!rows[0]) throw new HttpError(404, 'Rule not found');
    changed(userId);
    res.status(204).end();
  });
}
