import {
  type NotificationKind,
  notificationKinds,
  type NotificationSetting,
  type NotificationSettingInput,
} from './contract.js';
import { type UserDataPool, withUser } from './standard/user-data.js';

// #37 Settings per notification kind. A kind without a row has the default: Web Push on.

const defaults: Record<NotificationKind, NotificationSettingInput> = {
  reminder: { channels: ['web-push'], leadMinutes: [30], eveningBefore: true },
  urgent: { channels: ['web-push'], leadMinutes: [60], eveningBefore: false },
  conflict: { channels: ['web-push'], leadMinutes: [], eveningBefore: false },
  proposal: { channels: ['web-push'], leadMinutes: [], eveningBefore: false },
  report: { channels: ['web-push'], leadMinutes: [], eveningBefore: false },
};

const COLUMNS = 'kind, channels, lead_minutes, evening_before';

const toSetting = (row: Record<string, unknown>) =>
  ({
    kind: row['kind'],
    channels: row['channels'],
    leadMinutes: row['lead_minutes'],
    eveningBefore: row['evening_before'],
  }) as NotificationSetting;

/** Every kind once, in a fixed order. */
export async function readSettings(
  pool: UserDataPool,
  userId: string,
): Promise<NotificationSetting[]> {
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(`SELECT ${COLUMNS} FROM notification_settings WHERE user_id = $1`, [userId]),
  );
  const saved = new Map(rows.map(toSetting).map((setting) => [setting.kind, setting]));
  return notificationKinds.map((kind) => saved.get(kind) ?? { kind, ...defaults[kind] });
}

export async function saveSetting(
  pool: UserDataPool,
  userId: string,
  kind: NotificationKind,
  input: NotificationSettingInput,
): Promise<NotificationSetting> {
  // The furthest reminder first, and nothing twice.
  const leadMinutes = [...new Set(input.leadMinutes)].sort((a, b) => b - a);
  const { rows } = await withUser(pool, userId, (db) =>
    db.query(
      `INSERT INTO notification_settings (user_id, kind, channels, lead_minutes, evening_before)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (user_id, kind) DO UPDATE SET channels = EXCLUDED.channels,
         lead_minutes = EXCLUDED.lead_minutes, evening_before = EXCLUDED.evening_before, updated_at = now()
       RETURNING ${COLUMNS}`,
      [userId, kind, [...new Set(input.channels)], leadMinutes, input.eveningBefore],
    ),
  );
  return toSetting(rows[0]);
}
