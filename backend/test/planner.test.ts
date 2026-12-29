import assert from 'node:assert/strict';
import test from 'node:test';

import type { Rule, SavedRule } from '../src/contract.js';
import {
  addDays,
  type PlanInput,
  planWindow,
  type ProposedBlock,
  seoulDay,
} from '../src/planner.js';

// Monday 2099-01-05 to Sunday 2099-01-11.
const FROM = '2099-01-05';
const TO = '2099-01-11';
type Item = PlanInput['items'][number];
type Block = PlanInput['blocks'][number];

const at = (day: string, time: string) => new Date(`${day}T${time}:00+09:00`);
const item = (change: Partial<Item>): Item => ({
  app: 'study-log',
  id: 'a',
  kind: 'study',
  title: 'Chapter 3',
  start: FROM,
  minutes: 60,
  fixed: false,
  status: 'planned',
  path: '/plans',
  ...change,
});
const interview = (day: string, change: Partial<Item> = {}) =>
  item({
    app: 'job-hunt',
    id: 'i',
    kind: 'interview',
    title: 'Acme interview',
    start: `${day}T14:00:00+09:00`,
    fixed: true,
    ...change,
  });
const saved = (id: number, rule: Rule, priority = 1): SavedRule => ({
  id,
  rule,
  priority,
  enabled: true,
});
const workouts = (change: object = {}): Rule => ({
  kind: 'weekly_target',
  activity: 'workout',
  sessions: 3,
  minutes: 60,
  preferredFrom: '07:00',
  preferredTo: '08:30',
  notOnConsecutiveDays: true,
  ...change,
});
const studyDaily = (change: object = {}): Rule => ({
  kind: 'daily_target',
  activity: 'study',
  minutes: 90,
  preferredAfter: '20:00',
  maxBlocks: 2,
  minBlockMinutes: 45,
  ...change,
});
const preparation: Rule = {
  kind: 'event_preparation',
  event: 'interview',
  blocks: 2,
  minutes: 60,
  daysBefore: 3,
  lightWorkout: true,
};
const limits = (change: object = {}): Rule => ({
  kind: 'limits',
  sleepFrom: '00:00',
  sleepTo: '07:00',
  quietFrom: '23:00',
  quietTo: '07:00',
  gapMinutes: 15,
  maxMinutesPerWorkday: 180,
  ...change,
});
const confirmed = (block: ProposedBlock): Block => ({ ...block, status: 'confirmed' });
const plan = (input: Partial<PlanInput>) =>
  planWindow({
    from: FROM,
    to: TO,
    busy: [],
    items: [],
    blocks: [],
    rules: [],
    now: at('2099-01-04', '21:00'),
    ...input,
  });
const text = ({ title, start, minutes }: ProposedBlock) =>
  `${new Date(+start + 9 * 3_600_000).toISOString().slice(5, 16)} ${minutes} ${title}`;
const texts = (input: Partial<PlanInput>) => plan(input).proposals.map(text);

test('nothing to plan gives nothing', () => {
  assert.deepEqual(plan({}), { proposals: [], conflicts: [] });
});

test('a weekly target uses the preferred time and leaves a day between', () => {
  assert.deepEqual(texts({ rules: [saved(1, workouts())] }), [
    '01-05T07:00 60 Workout',
    '01-07T07:00 60 Workout',
    '01-09T07:00 60 Workout',
  ]);
});

test('sessions of an app count, also the ones before the window', () => {
  const done = item({ app: 'workout-memo', kind: 'workout', status: 'done', start: '2099-01-05' });
  const block = confirmed({
    kind: 'workout',
    title: 'Workout',
    start: at('2099-01-05', '07:00'),
    minutes: 60,
    ruleId: 1,
    app: null,
    itemId: null,
  });
  // The confirmed block of Monday and the workout recorded on Monday are one session.
  assert.deepEqual(
    texts({ from: '2099-01-06', items: [done], blocks: [block], rules: [saved(1, workouts())] }),
    ['01-07T07:00 60 Workout', '01-09T07:00 60 Workout'],
  );
});

test('a fixed event is never moved, and the gap around it is kept', () => {
  const event = interview(FROM, { start: `${FROM}T07:30:00+09:00`, minutes: 60 });
  assert.deepEqual(
    texts({ items: [event, item({ kind: 'task', start: `${FROM}T07:30:00+09:00` })] }),
    ['01-05T08:45 60 Chapter 3'],
  );
});

test('busy times are left free', () => {
  const busy = [{ start: at(FROM, '09:00'), end: at(FROM, '12:00') }];
  assert.deepEqual(texts({ busy, items: [item({})] }), ['01-05T12:15 60 Chapter 3']);
});

test('a daily target is one block after the preferred time, or two when one does not fit', () => {
  const day = { to: FROM, rules: [saved(1, studyDaily())] };
  assert.deepEqual(texts(day), ['01-05T20:00 90 Study']);
  const busy = [{ start: at(FROM, '21:00'), end: at(FROM, '21:45') }];
  assert.deepEqual(texts({ ...day, busy }), ['01-05T20:00 45 Study', '01-05T22:00 45 Study']);
  // The study that an app planned is part of the target.
  assert.deepEqual(texts({ ...day, items: [item({ minutes: 45 })] }), [
    '01-05T09:00 45 Chapter 3',
    '01-05T20:00 45 Study',
  ]);
});

test('an interview gets its preparation on the days before, and that day has no workout', () => {
  const rules = [saved(1, workouts()), saved(2, preparation)];
  assert.deepEqual(texts({ rules, items: [interview('2099-01-09')] }), [
    '01-05T07:00 60 Workout',
    '01-06T09:00 60 Prepare: Acme interview',
    '01-07T07:00 60 Workout',
    '01-07T09:00 60 Prepare: Acme interview',
    '01-10T07:00 60 Workout',
  ]);
});

test('a workout that an app planned on the day of an interview is light', () => {
  const push = item({
    app: 'workout-memo',
    kind: 'workout',
    title: 'Push day',
    start: '2099-01-09',
  });
  const items = [interview('2099-01-09'), push];
  const light = texts({ rules: [saved(2, preparation)], items }).filter((line) =>
    /Push/.test(line),
  );
  assert.deepEqual(light, ['01-09T09:00 30 Push day (light)']);
});

test('project time is split over the days', () => {
  const rule: Rule = {
    kind: 'project_time',
    project: 'home',
    hoursPerWeek: 4,
    minBlockMinutes: 90,
  };
  assert.deepEqual(texts({ rules: [saved(1, rule)] }), [
    '01-05T09:00 90 home',
    '01-06T09:00 150 home',
  ]);
});

test('a plan without a length is placed only when a weekly target gives one', () => {
  const push = item({ app: 'workout-memo', kind: 'workout', title: 'Push day', minutes: null });
  assert.deepEqual(texts({ items: [push] }), []);
  assert.deepEqual(texts({ items: [push], rules: [saved(1, workouts({ sessions: 1 }))] }), [
    '01-05T07:00 60 Push day',
  ]);
});

test('the rule with the higher priority gets the place', () => {
  const morning = (project: string): Rule => ({
    kind: 'project_time',
    project,
    hoursPerWeek: 1,
    minBlockMinutes: 60,
  });
  const rules = [saved(1, morning('low'), 0), saved(2, morning('high'), 2)];
  assert.deepEqual(texts({ rules }), ['01-05T09:00 60 high', '01-05T10:15 60 low']);
});

test('conflicts: two fixed things at one time, and work without room', () => {
  const other = interview('2099-01-06', {
    id: 'j',
    title: 'Exam',
    start: '2099-01-06T14:30:00+09:00',
  });
  assert.deepEqual(plan({ items: [interview('2099-01-06'), other] }).conflicts, [
    { kind: 'overlap', day: '2099-01-06', titles: ['Acme interview', 'Exam'] },
  ]);
  const tight = saved(9, limits({ maxMinutesPerWorkday: 30 }));
  assert.deepEqual(plan({ rules: [tight, saved(1, workouts())] }).conflicts, [
    { kind: 'no_room', day: TO, title: 'Workout', missing: 120 },
  ]);
  assert.deepEqual(plan({ rules: [tight], items: [item({})] }), {
    proposals: [],
    conflicts: [{ kind: 'no_room', day: FROM, title: 'Chapter 3', missing: 60 }],
  });
});

test('a week that goes on after the window is not a conflict yet', () => {
  const tight = saved(9, limits({ maxMinutesPerWorkday: 30 }));
  assert.deepEqual(plan({ to: '2099-01-08', rules: [tight, saved(1, workouts())] }).conflicts, []);
});

test('a declined block is not proposed on that day again', () => {
  const rules = [saved(1, workouts())];
  const [first] = plan({ rules }).proposals;
  assert.deepEqual(texts({ rules, blocks: [{ ...first!, status: 'declined' }] }), [
    '01-06T07:00 60 Workout',
    '01-08T07:00 60 Workout',
    '01-10T07:00 60 Workout',
  ]);
});

/** A small seeded generator (mulberry32), so a failure can be repeated from its seed. */
function random(seed: number) {
  let state = seed;
  const next = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };
  const int = (min: number, max: number) => min + Math.floor(next() * (max - min + 1));
  return { int, pick: <T>(values: readonly T[]) => values[int(0, values.length - 1)]! };
}

function randomInput(seed: number) {
  const { int, pick } = random(seed);
  const time = () => `${String(int(7, 21)).padStart(2, '0')}:${pick(['00', '20', '45'])}`;
  const items = Array.from({ length: int(0, 14) }, (_, index): Item => {
    const day = addDays(FROM, int(-3, 16));
    const kind = pick(['workout', 'study', 'interview', 'task'] as const);
    const fixed = kind === 'interview' || pick([true, false, false]);
    const start = fixed || pick([true, false]) ? `${day}T${time()}:00+09:00` : day;
    const status = pick(['planned', 'planned', 'done', 'skipped'] as const);
    const minutes = pick([null, 30, 60, 90]);
    return item({ id: `x${index}`, kind, title: `Item ${index}`, start, fixed, status, minutes });
  });
  const rules = [
    saved(
      1,
      workouts({ sessions: int(1, 5), notOnConsecutiveDays: pick([true, false]) }),
      int(0, 2),
    ),
    saved(2, studyDaily({ minutes: int(9, 24) * 5, maxBlocks: int(1, 3) }), int(0, 2)),
    saved(3, preparation, int(0, 2)),
    saved(4, {
      kind: 'project_time',
      project: 'home',
      hoursPerWeek: int(1, 8),
      minBlockMinutes: 45,
    }),
    saved(5, limits({ gapMinutes: int(0, 30), maxMinutesPerWorkday: int(6, 48) * 10 })),
  ].filter(() => pick([true, true, false]));
  const busy = Array.from({ length: int(0, 4) }, () => {
    const start = at(addDays(FROM, int(0, 6)), time());
    return { start, end: new Date(+start + int(1, 6) * 1_800_000) };
  });
  return { items, rules, busy };
}

test('300 random weeks: the limits hold, and a second run adds nothing', () => {
  for (let seed = 1; seed <= 300; seed += 1) {
    const input = randomInput(seed);
    const label = `seed ${seed}`;
    const result = plan(input);
    assert.deepEqual(plan(input), result, `${label}: the same input, the same plan`);
    // The order in which the apps answer does not matter.
    assert.deepEqual(plan({ ...input, items: [...input.items].reverse() }), result, label);

    const rule = input.rules.find(({ rule: { kind } }) => kind === 'limits')?.rule;
    const { gapMinutes, maxMinutesPerWorkday } = (rule ?? limits()) as Extract<
      Rule,
      { kind: 'limits' }
    >;
    const taken = [
      ...input.busy.map(({ start, end }) => [+start, +end]),
      ...input.items
        .filter(({ fixed, status, start }) => fixed && status === 'planned' && start.length > 10)
        .map(({ start, minutes }) => [
          Date.parse(start),
          Date.parse(start) + (minutes ?? 60) * 60_000,
        ]),
    ];
    const perDay = new Map<string, number>();
    for (const { start, minutes } of result.proposals) {
      const day = seoulDay(start);
      const end = +start + minutes * 60_000;
      assert.ok(day >= FROM && day <= TO, `${label}: inside the window`);
      assert.ok(+start >= +at(day, '07:00') && end <= +at(day, '23:00'), `${label}: not at night`);
      for (const [a, b] of taken)
        assert.ok(
          end + gapMinutes * 60_000 <= a! || +start >= b! + gapMinutes * 60_000,
          `${label}: free`,
        );
      taken.push([+start, end]);
      perDay.set(day, (perDay.get(day) ?? 0) + minutes);
    }
    for (const [day, minutes] of perDay)
      if (day < '2099-01-10') assert.ok(minutes <= maxMinutesPerWorkday, `${label}: a working day`);

    const after = plan({ ...input, blocks: result.proposals.map(confirmed) });
    assert.deepEqual(
      after.proposals,
      [],
      `${label}: everything confirmed, nothing more to propose`,
    );
  }
});
