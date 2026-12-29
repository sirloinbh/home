// The input contract: the API validates with these schemas and the forms use the same ones. After a change run
// `npm run contract:sync`, which copies this file to backend/src/contract.ts.
import { z } from 'zod/v4';

// #33 The planning rules (project-standards docs/personal-assistant.md, section 5): short and structured, not free text.

const int = (min: number, max: number) => {
  const message = `Enter a whole number from ${min} to ${max}`;
  return z.int(message).min(min, message).max(max, message);
};
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, 'Enter a time such as 07:30');

/** What a target is for: the same kinds as the plans the apps send (`schedule_items`). */
export const activities = ['workout', 'study', 'routine', 'task', 'other'] as const;
export const events = ['interview', 'exam'] as const;

/** `sessions` a week of `minutes` each, for example 3 workouts of 60 minutes between 07:00 and 08:30. */
const weeklyTarget = z
  .object({
    kind: z.literal('weekly_target'),
    activity: z.enum(activities),
    sessions: int(1, 21),
    minutes: int(10, 600),
    preferredFrom: time.nullable(),
    preferredTo: time.nullable(),
    notOnConsecutiveDays: z.boolean(),
  })
  .refine((rule) => (rule.preferredFrom === null) === (rule.preferredTo === null), {
    path: ['preferredTo'],
    message: 'Enter both preferred times, or neither',
  })
  .refine(
    (rule) =>
      rule.preferredFrom === null ||
      rule.preferredTo === null ||
      rule.preferredFrom < rule.preferredTo,
    { path: ['preferredTo'], message: 'The end must be after the start' },
  );

/** `minutes` a day in at most `maxBlocks` blocks of at least `minBlockMinutes`. */
const dailyTarget = z
  .object({
    kind: z.literal('daily_target'),
    activity: z.enum(activities),
    minutes: int(10, 960),
    preferredAfter: time.nullable(),
    maxBlocks: int(1, 6),
    minBlockMinutes: int(10, 600),
  })
  .refine((rule) => rule.minBlockMinutes <= rule.minutes, {
    path: ['minBlockMinutes'],
    message: 'A block cannot be longer than the daily target',
  });

const projectTime = z
  .object({
    kind: z.literal('project_time'),
    project: z.string().trim().min(1, 'Enter a project name').max(60, 'Use at most 60 characters'),
    hoursPerWeek: int(1, 60),
    minBlockMinutes: int(10, 600),
  })
  .refine((rule) => rule.minBlockMinutes <= rule.hoursPerWeek * 60, {
    path: ['minBlockMinutes'],
    message: 'A block cannot be longer than the weekly time',
  });

/** `blocks` of `minutes` in the `daysBefore` days before the event. */
const eventPreparation = z.object({
  kind: z.literal('event_preparation'),
  event: z.enum(events),
  blocks: int(1, 10),
  minutes: int(10, 600),
  daysBefore: int(1, 14),
  lightWorkout: z.boolean(),
});

/** Times when nothing is planned. A range may pass midnight, for example 23:00 to 07:00. */
const limits = z
  .object({
    kind: z.literal('limits'),
    sleepFrom: time,
    sleepTo: time,
    quietFrom: time,
    quietTo: time,
    gapMinutes: int(0, 120),
    maxMinutesPerWorkday: int(30, 960),
  })
  .refine((rule) => rule.sleepFrom !== rule.sleepTo, {
    path: ['sleepTo'],
    message: 'The end must differ from the start',
  })
  .refine((rule) => rule.quietFrom !== rule.quietTo, {
    path: ['quietTo'],
    message: 'The end must differ from the start',
  });

export const ruleSchema = z.discriminatedUnion('kind', [
  weeklyTarget,
  dailyTarget,
  projectTime,
  eventPreparation,
  limits,
]);
export type Rule = z.infer<typeof ruleSchema>;
export type RuleKind = Rule['kind'];

/** `priority`: 0 low, 1 normal, 2 high. */
export const ruleInputSchema = z.object({
  rule: ruleSchema,
  priority: z.int().min(0).max(2),
  enabled: z.boolean(),
});
export type RuleInput = z.infer<typeof ruleInputSchema>;

export const savedRuleSchema = z.object({ id: z.int(), ...ruleInputSchema.shape });
export type SavedRule = z.infer<typeof savedRuleSchema>;

// #37 Notifications (project-standards docs/personal-assistant.md, section 7): settings per kind.

export const notificationKinds = ['reminder', 'urgent', 'conflict', 'proposal', 'report'] as const;
export type NotificationKind = (typeof notificationKinds)[number];
/** Every channel a setting can name. Which ones can send is up to the server; Web Push is the first. */
const notificationChannels = ['web-push', 'email', 'telegram', 'kakao'] as const;
export type NotificationChannel = (typeof notificationChannels)[number];

export const notificationSettingInputSchema = z.object({
  /** Where this kind is sent. Empty: nowhere. */
  channels: z.array(z.enum(notificationChannels)).max(notificationChannels.length),
  /** How long before an event, in minutes, at most 5 times. Used by `reminder` and `urgent`. */
  leadMinutes: z.array(int(5, 10_080)).max(5, 'Choose at most 5 times'),
  /** Also at 21:00 the evening before. Used by `reminder`. */
  eveningBefore: z.boolean(),
});
export type NotificationSettingInput = z.infer<typeof notificationSettingInputSchema>;

export const notificationSettingSchema = z.object({
  kind: z.enum(notificationKinds),
  ...notificationSettingInputSchema.shape,
});
export type NotificationSetting = z.infer<typeof notificationSettingSchema>;
