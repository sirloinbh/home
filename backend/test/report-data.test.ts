import assert from 'node:assert/strict';
import test from 'node:test';

import type { ReportPeriod, Schedule } from '../src/contract.js';
import type { PlannedBlock } from '../src/planner.js';
import { reportData, reportDays } from '../src/report-data.js';
import { reportNotification } from '../src/reports.js';

type Item = Schedule['items'][number];
const seoul = (time: string) => new Date(`${time}:00+09:00`);
const item = (id: string, start: string, change: Partial<Item> = {}): Item => ({
  app: 'study-log',
  id,
  kind: 'study',
  title: id,
  start,
  minutes: 60,
  fixed: false,
  status: 'planned',
  path: '/plans',
  ...change,
});
const block = (start: string, change: Partial<PlannedBlock> = {}): PlannedBlock => ({
  kind: 'project',
  title: 'home',
  start: seoul(start),
  minutes: 90,
  ruleId: 1,
  app: null,
  itemId: null,
  status: 'confirmed',
  ...change,
});
const build = (
  period: ReportPeriod,
  now: Date,
  items: Item[],
  blocks: PlannedBlock[] = [],
  apps: Schedule['apps'] = [],
) => {
  const days = reportDays(period, now);
  const schedule = { connected: true, items, apps };
  return { days, data: reportData({ period, days, schedule, blocks, headlines: [], now }) };
};

test('the days of each report', () => {
  assert.deepEqual(reportDays('day', seoul('2026-12-30T07:00')), {
    start: '2026-12-30',
    end: '2026-12-30',
    past: { from: '2026-12-29', to: '2026-12-29' },
    ahead: { from: '2026-12-30', to: '2026-12-30' },
  });
  const week = {
    start: '2026-12-21',
    end: '2026-12-27',
    past: { from: '2026-12-21', to: '2026-12-27' },
    ahead: { from: '2026-12-28', to: '2027-01-03' },
  };
  // Sunday evening, and a retry after midnight.
  assert.deepEqual(reportDays('week', seoul('2026-12-27T20:00')), week);
  assert.deepEqual(reportDays('week', seoul('2026-12-28T00:05')), week);
  assert.deepEqual(reportDays('month', seoul('2027-01-01T09:00')), {
    start: '2026-12-01',
    end: '2026-12-31',
    past: { from: '2026-12-01', to: '2026-12-31' },
    ahead: null,
  });
});

test('the report of a day has the figures of yesterday, and today in order with its clashes', () => {
  const { days, data } = build(
    'day',
    seoul('2026-12-30T07:00'),
    [
      item('done', '2026-12-29', { status: 'done' }),
      item('skipped', '2026-12-29', { status: 'skipped' }),
      item('push', '2026-12-29', { app: 'workout-memo', kind: 'workout' }),
      item('book', '2026-12-30'),
      item('talk', '2026-12-30T14:00:00+09:00', { kind: 'interview', fixed: true }),
      item('exam', '2026-12-30T14:30:00+09:00', { kind: 'exam', fixed: true }),
      item('tomorrow', '2026-12-31'),
    ],
    [
      block('2026-12-29T21:00'),
      block('2026-12-30T20:00', { kind: 'study', title: 'book', app: 'study-log', itemId: 'book' }),
      block('2026-12-30T09:00', { status: 'proposed' }),
    ],
    [
      { app: 'study-log', status: 'fresh', fetchedAt: null },
      { app: 'plan-routine', status: 'cached', fetchedAt: null },
      { app: 'job-hunt', status: 'not_connected', fetchedAt: null },
    ],
  );
  assert.deepEqual(data.past, {
    from: '2026-12-29',
    to: '2026-12-29',
    kinds: [
      { kind: 'study', planned: 2, done: 1 },
      { kind: 'workout', planned: 1, done: 0 },
    ],
    apps: [
      { app: 'study-log', planned: 2, done: 1 },
      { app: 'workout-memo', planned: 1, done: 0 },
    ],
    parts: [],
    blocks: { count: 1, minutes: 90 },
  });
  assert.deepEqual(
    data.ahead?.plans.map(({ start, title }) => `${start.slice(11, 16)} ${title}`),
    ['14:00 talk', '14:30 exam', '20:00 book'],
  );
  assert.deepEqual(data.ahead?.conflicts, [
    { kind: 'overlap', day: '2026-12-30', titles: ['talk', 'exam'] },
  ]);
  assert.deepEqual(data.missing, ['plan-routine']);
  const sent = reportNotification('day', days, data);
  assert.equal(sent.body, 'Today: 3 plans, 1 conflict. Yesterday: 1 of 3 plans done.');
  assert.equal(sent.slot, '2026-12-30');
});

test('a week is split into days, a month into weeks', () => {
  const items = [
    item('a', '2026-12-01', { status: 'done' }),
    item('b', '2026-12-26'),
    item('c', '2026-12-27', { status: 'done' }),
    item('d', '2026-12-31'),
  ];
  const week = build('week', seoul('2026-12-27T20:00'), items).data;
  assert.equal(week.past.parts.length, 7);
  assert.deepEqual(week.past.parts.slice(5), [
    { from: '2026-12-26', to: '2026-12-26', planned: 1, done: 0 },
    { from: '2026-12-27', to: '2026-12-27', planned: 1, done: 1 },
  ]);
  assert.equal(week.ahead?.plans.length, 1);
  const { days, data: month } = build('month', seoul('2027-01-01T09:00'), items);
  assert.deepEqual(
    month.past.parts.map(({ from, to, planned }) => `${from.slice(8)}-${to.slice(8)}: ${planned}`),
    ['01-06: 1', '07-13: 0', '14-20: 0', '21-27: 2', '28-31: 1'],
  );
  assert.equal(month.ahead, null);
  assert.equal(reportNotification('month', days, month).body, 'Last month: 2 of 4 plans done.');
});
