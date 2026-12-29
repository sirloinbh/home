import {
  activities,
  events,
  type Rule,
  type RuleInput,
  ruleInputSchema,
  type RuleKind,
} from '../../../shared/contract';

// #33 What the form of each rule kind asks for. The checks are the ones of shared/contract.ts, the same as the API's.

type Field = { name: string; label: string } & (
  | { type: 'number' | 'time' | 'optional-time' | 'text' | 'check' }
  | { type: 'choice'; options: readonly string[] }
);
/** Form values as the controls hold them: text, or a check mark. */
export type RuleValues = Record<string, string | boolean>;

export const kindLabels: Record<RuleKind, string> = {
  weekly_target: 'Weekly target',
  daily_target: 'Daily target',
  project_time: 'Project time',
  event_preparation: 'Event preparation',
  limits: 'Limits',
};
export const ruleKinds = Object.keys(kindLabels) as RuleKind[];
export const priorityLabels = ['Low', 'Normal', 'High'] as const;

const activity: Field = {
  name: 'activity',
  label: 'Activity',
  type: 'choice',
  options: activities,
};
export const ruleFields: Record<RuleKind, readonly Field[]> = {
  weekly_target: [
    activity,
    { name: 'sessions', label: 'Sessions a week', type: 'number' },
    { name: 'minutes', label: 'Minutes per session', type: 'number' },
    { name: 'preferredFrom', label: 'Preferred from (optional)', type: 'optional-time' },
    { name: 'preferredTo', label: 'Preferred to (optional)', type: 'optional-time' },
    { name: 'notOnConsecutiveDays', label: 'Not on two days in a row', type: 'check' },
  ],
  daily_target: [
    activity,
    { name: 'minutes', label: 'Minutes a day', type: 'number' },
    { name: 'preferredAfter', label: 'Preferred after (optional)', type: 'optional-time' },
    { name: 'maxBlocks', label: 'Blocks a day at most', type: 'number' },
    { name: 'minBlockMinutes', label: 'Shortest block in minutes', type: 'number' },
  ],
  project_time: [
    { name: 'project', label: 'Project', type: 'text' },
    { name: 'hoursPerWeek', label: 'Hours a week', type: 'number' },
    { name: 'minBlockMinutes', label: 'Shortest block in minutes', type: 'number' },
  ],
  event_preparation: [
    { name: 'event', label: 'Event', type: 'choice', options: events },
    { name: 'blocks', label: 'Preparation blocks', type: 'number' },
    { name: 'minutes', label: 'Minutes per block', type: 'number' },
    { name: 'daysBefore', label: 'Within how many days before', type: 'number' },
    { name: 'lightWorkout', label: 'Light workout on the day of the event', type: 'check' },
  ],
  limits: [
    { name: 'sleepFrom', label: 'Sleep from', type: 'time' },
    { name: 'sleepTo', label: 'Sleep to', type: 'time' },
    { name: 'quietFrom', label: 'Quiet hours from', type: 'time' },
    { name: 'quietTo', label: 'Quiet hours to', type: 'time' },
    { name: 'gapMinutes', label: 'Minutes between blocks', type: 'number' },
    {
      name: 'maxMinutesPerWorkday',
      label: 'Planned minutes on a working day at most',
      type: 'number',
    },
  ],
};

/** What a new rule starts with: the examples of the design. */
const starts: { [K in RuleKind]: Extract<Rule, { kind: K }> } = {
  weekly_target: {
    kind: 'weekly_target',
    activity: 'workout',
    sessions: 3,
    minutes: 60,
    preferredFrom: null,
    preferredTo: null,
    notOnConsecutiveDays: true,
  },
  daily_target: {
    kind: 'daily_target',
    activity: 'study',
    minutes: 90,
    preferredAfter: null,
    maxBlocks: 2,
    minBlockMinutes: 45,
  },
  project_time: { kind: 'project_time', project: '', hoursPerWeek: 4, minBlockMinutes: 60 },
  event_preparation: {
    kind: 'event_preparation',
    event: 'interview',
    blocks: 2,
    minutes: 60,
    daysBefore: 3,
    lightWorkout: true,
  },
  limits: {
    kind: 'limits',
    sleepFrom: '00:00',
    sleepTo: '07:00',
    quietFrom: '23:00',
    quietTo: '07:00',
    gapMinutes: 15,
    maxMinutesPerWorkday: 180,
  },
};

export const startRule = (kind: RuleKind): Rule => starts[kind];

export const toValues = (rule: Rule): RuleValues =>
  Object.fromEntries(
    Object.entries(rule).map(([name, value]) => [
      name,
      typeof value === 'boolean' ? value : String(value ?? ''),
    ]),
  );

/** The input for the API, or the message of each wrong field by its name. */
export function readRule(
  kind: RuleKind,
  values: RuleValues,
  rest: Pick<RuleInput, 'priority' | 'enabled'>,
): { input: RuleInput } | { errors: Record<string, string> } {
  const rule = Object.fromEntries(
    ruleFields[kind].map(({ name, type }) => {
      const value = values[name];
      if (type === 'number') return [name, value === '' ? undefined : Number(value)];
      if (type === 'optional-time') return [name, value === '' ? null : value];
      return [name, value];
    }),
  );
  const parsed = ruleInputSchema.safeParse({ ...rest, rule: { kind, ...rule } });
  if (parsed.success) return { input: parsed.data };
  return { errors: fieldMessages(parsed.error.issues) };
}

/** `[{ path: 'rule.minutes', message }]` → `{ minutes: message }`, the first message of each field. */
export function fieldMessages(
  issues: readonly { path: string | readonly PropertyKey[]; message: string }[],
) {
  const errors: Record<string, string> = {};
  for (const { path, message } of issues) {
    const name = (typeof path === 'string' ? path : path.map(String).join('.')).replace(
      /^rule\./,
      '',
    );
    errors[name] ??= message;
  }
  return errors;
}

export const capitalized = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);

/** A rule in one or two short lines for the list. */
export function ruleText(rule: Rule): { title: string; detail: string } {
  switch (rule.kind) {
    case 'weekly_target':
      return {
        title: `${capitalized(rule.activity)}: ${rule.sessions} × ${rule.minutes} minutes a week`,
        detail: [
          rule.preferredFrom && `Preferred ${rule.preferredFrom} to ${rule.preferredTo}`,
          rule.notOnConsecutiveDays && 'Not on two days in a row',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'daily_target':
      return {
        title: `${capitalized(rule.activity)}: ${rule.minutes} minutes a day`,
        detail: [
          rule.preferredAfter && `Preferred after ${rule.preferredAfter}`,
          `At most ${rule.maxBlocks} ${rule.maxBlocks === 1 ? 'block' : 'blocks'} of at least ${rule.minBlockMinutes} minutes`,
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'project_time':
      return {
        title: `${rule.project}: ${rule.hoursPerWeek} ${rule.hoursPerWeek === 1 ? 'hour' : 'hours'} a week`,
        detail: `Blocks of at least ${rule.minBlockMinutes} minutes`,
      };
    case 'event_preparation':
      return {
        title: `${capitalized(rule.event)}: ${rule.blocks} × ${rule.minutes} minutes of preparation`,
        detail: [
          `In the ${rule.daysBefore === 1 ? 'day' : `${rule.daysBefore} days`} before`,
          rule.lightWorkout && 'Light workout that day',
        ]
          .filter(Boolean)
          .join(' · '),
      };
    case 'limits':
      return {
        title: `Sleep ${rule.sleepFrom} to ${rule.sleepTo}, quiet hours ${rule.quietFrom} to ${rule.quietTo}`,
        detail: `${rule.gapMinutes} minutes between blocks · At most ${rule.maxMinutesPerWorkday} planned minutes on a working day`,
      };
  }
}
