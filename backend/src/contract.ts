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

// #31 The schedule: `schedule_items` of every app (project-standards docs/ai-tools.md), merged by home.

/** The apps that offer `schedule_items`. */
export const scheduleApps = [
  'cert-manager',
  'job-hunt',
  'plan-routine',
  'study-log',
  'workout-memo',
] as const;

const scheduleKinds = [
  'workout',
  'study',
  'interview',
  'exam',
  'routine',
  'task',
  'other',
] as const;
export type ScheduleKind = (typeof scheduleKinds)[number];

export const scheduleItemSchema = z.object({
  /** Stable within its app. */
  id: z.string().min(1).max(64),
  kind: z.enum(scheduleKinds),
  title: z.string().min(1).max(60),
  /** A Seoul date (some time that day), or a date-time with `+09:00`. */
  start: z.union([
    z.iso.date(),
    z.string().regex(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?\+09:00$/),
  ]),
  minutes: z.int().min(1).max(1440).nullable(),
  /** The time cannot move. */
  fixed: z.boolean(),
  status: z.enum(['planned', 'done', 'skipped']),
  /** Where it opens in its app. */
  path: z
    .string()
    .max(200)
    .regex(/^\/(?!\/)\S*$/),
});
export type ScheduleItem = z.infer<typeof scheduleItemSchema>;

export const scheduleRangeSchema = z
  .object({ from: z.iso.date('Enter a date'), to: z.iso.date('Enter a date') })
  .refine(({ from, to }) => from <= to, { path: ['to'], message: 'The end is before the start' })
  .refine(({ from, to }) => Date.parse(to) - Date.parse(from) <= 61 * 86_400_000, {
    path: ['to'],
    message: 'Ask for at most 62 days',
  });
export type ScheduleRange = z.infer<typeof scheduleRangeSchema>;

export const scheduleSchema = z.object({
  /** False: the server has no access to shared-ai yet, so no app was asked. */
  connected: z.boolean(),
  items: z.array(z.object({ app: z.enum(scheduleApps), ...scheduleItemSchema.shape })),
  /**
   * How each app answered. `fresh`: now. `cached`: it did not, and its last answer (`fetchedAt`) is used.
   * `unavailable`: it did not, and there is no earlier answer. `not_connected`: shared-ai does not know its plans.
   */
  apps: z.array(
    z.object({
      app: z.enum(scheduleApps),
      status: z.enum(['fresh', 'cached', 'unavailable', 'not_connected']),
      fetchedAt: z.iso.datetime().nullable(),
    }),
  ),
});
export type Schedule = z.infer<typeof scheduleSchema>;
export type ScheduleApp = Schedule['apps'][number]['app'];

// #34 The plan: blocks that home proposes for flexible work, and what it cannot solve.

/** The kinds of the plans, and work that only home knows. */
export const blockKinds = [...scheduleKinds, 'project', 'preparation'] as const;
export type BlockKind = (typeof blockKinds)[number];

export const planBlockSchema = z.object({
  id: z.int(),
  kind: z.enum(blockKinds),
  title: z.string(),
  start: z.iso.datetime(),
  minutes: z.int(),
  /** The plan of an app that the block gives a time to, or (kind `preparation`) that it prepares for. */
  app: z.enum(scheduleApps).nullable(),
  itemId: z.string().nullable(),
  status: z.enum(['proposed', 'confirmed']),
});
export type PlanBlock = z.infer<typeof planBlockSchema>;

export const planConflictSchema = z.discriminatedUnion('kind', [
  /** Two things that cannot move are at the same time. */
  z.object({
    kind: z.literal('overlap'),
    day: z.iso.date(),
    titles: z.tuple([z.string(), z.string()]),
  }),
  /** `missing` minutes found no free time; `day` is the last day they could be on. */
  z.object({ kind: z.literal('no_room'), day: z.iso.date(), title: z.string(), missing: z.int() }),
]);
export type PlanConflict = z.infer<typeof planConflictSchema>;

export const planSchema = z.object({
  /** False: an app did not answer (or none is connected), so the proposals are the ones of the last run. */
  current: z.boolean(),
  /** From today on. */
  blocks: z.array(planBlockSchema),
  conflicts: z.array(planConflictSchema),
});
export type Plan = z.infer<typeof planSchema>;

/** The answer to proposals. A confirmed block can still be declined. */
export const planAnswerSchema = z.object({
  ids: z.array(z.int().positive()).min(1).max(200),
  status: z.enum(['confirmed', 'declined']),
});
export type PlanAnswer = z.infer<typeof planAnswerSchema>;

// #36 The reports, written by jobs, and the insights of shared-ai about one app.

export const reportPeriods = ['day', 'week', 'month'] as const;
export type ReportPeriod = (typeof reportPeriods)[number];

const doneOf = { planned: z.int(), done: z.int() };
const dates = { from: z.iso.date(), to: z.iso.date() };

export const reportDataSchema = z.object({
  /** What was planned in the apps and what was done: yesterday, the week or the month. */
  past: z.object({
    ...dates,
    kinds: z.array(z.object({ kind: z.enum(scheduleKinds), ...doneOf })),
    apps: z.array(z.object({ app: z.enum(scheduleApps), ...doneOf })),
    /** The days of a week, or the weeks of a month. Empty for a day. */
    parts: z.array(z.object({ ...dates, ...doneOf })),
    /** Confirmed time in home's own plan. */
    blocks: z.object({ count: z.int(), minutes: z.int() }),
  }),
  /** Today, or the next week. Not in the report of a month. */
  ahead: z
    .object({
      ...dates,
      plans: z.array(z.object({ start: z.string(), kind: z.enum(blockKinds), title: z.string() })),
      conflicts: z.array(planConflictSchema),
    })
    .nullable(),
  /** One line per app about today, in the report of a day. */
  headlines: z.array(z.object({ app: z.string(), headline: z.string() })),
  /** Apps whose plans are missing, or are from an earlier answer. */
  missing: z.array(z.enum(scheduleApps)),
});
export type ReportData = z.infer<typeof reportDataSchema>;

export const reportSchema = z.object({
  id: z.int(),
  period: z.enum(reportPeriods),
  start: z.iso.date(),
  end: z.iso.date(),
  data: reportDataSchema,
  /** The text of Claude; null until shared-ai has written it. */
  summary: z.string().nullable(),
});
export type Report = z.infer<typeof reportSchema>;

export const reportQuerySchema = z.object({ period: z.enum(reportPeriods) });

export const insightSchema = z.object({
  id: z.int(),
  app: z.string(),
  period: z.enum(reportPeriods),
  start: z.iso.date(),
  end: z.iso.date(),
  title: z.string(),
  body: z.string(),
});
export type Insight = z.infer<typeof insightSchema>;

export const insightQuerySchema = z.object({ app: z.string().min(1).max(64).optional() });
