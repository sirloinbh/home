import {
  type PlanConflict,
  type ReportData,
  type ReportPeriod,
  type Schedule,
  type ScheduleApp,
} from './contract.js';
import { addDays, mondayOf, type PlannedBlock, planWindow, seoulDay } from './planner.js';

// #36 The figures of a report: pure functions over the plans of the apps and home's own blocks.

type Days = { from: string; to: string };
/** `start` and `end` name the report; `past` is what it looks back on and `ahead` what it looks forward to. */
export type ReportDays = { start: string; end: string; past: Days; ahead: Days | null };

/** The report that is due now, or was last: a late run writes the same report. */
export function reportDays(period: ReportPeriod, now: Date): ReportDays {
  const today = seoulDay(now);
  if (period === 'day') {
    const yesterday = addDays(today, -1);
    const past = { from: yesterday, to: yesterday };
    return { start: today, end: today, past, ahead: { from: today, to: today } };
  }
  if (period === 'week') {
    // On Sunday this week, on any other day the one before.
    const monday = mondayOf(addDays(today, -6));
    const past = { from: monday, to: addDays(monday, 6) };
    const ahead = { from: addDays(monday, 7), to: addDays(monday, 13) };
    return { start: past.from, end: past.to, past, ahead };
  }
  const to = addDays(`${today.slice(0, 7)}-01`, -1);
  const past = { from: `${to.slice(0, 7)}-01`, to };
  return { start: past.from, end: past.to, past, ahead: null };
}

type Plan = Schedule['items'][number];
const dayOf = ({ start }: Pick<Plan, 'start'>) => start.slice(0, 10);
const within = ({ from, to }: Days, day: string) => day >= from && day <= to;

const count = (items: Plan[]) => ({
  planned: items.length,
  done: items.filter(({ status }) => status === 'done').length,
});

/** Planned and done per value of a field, in the order of the most planned. */
function per<K extends 'kind' | 'app'>(items: Plan[], field: K) {
  const values = [...new Set(items.map((item) => item[field]))].sort();
  return values
    .map((value) => ({
      [field]: value,
      ...count(items.filter((item) => item[field] === value)),
    }))
    .sort((a, b) => b.planned - a.planned) as ({ [key in K]: Plan[K] } & ReturnType<
    typeof count
  >)[];
}

/** The days of a week, or the weeks (Monday to Sunday) of a month. */
function partsOf(period: ReportPeriod, { from, to }: Days): Days[] {
  if (period === 'day') return [];
  const parts: Days[] = [];
  for (let start = from; start <= to; start = addDays(parts.at(-1)!.to, 1)) {
    const end = period === 'week' ? start : addDays(mondayOf(start), 6);
    parts.push({ from: start, to: end < to ? end : to });
  }
  return parts;
}

/** The clock time in Seoul, in the form the plans of the apps have. */
const seoulStart = (time: Date) =>
  `${new Date(+time + 9 * 3_600_000).toISOString().slice(0, 19)}+09:00`;

function aheadOf(ahead: Days, items: Plan[], confirmed: PlannedBlock[], now: Date) {
  const isFor = (block: PlannedBlock, item: Plan) =>
    block.kind !== 'preparation' &&
    block.app === item.app &&
    block.itemId === item.id &&
    seoulDay(block.start) === dayOf(item);
  const plans = [
    // A plan with a confirmed time is listed once, at that time.
    ...items.filter(
      (item) =>
        item.status === 'planned' &&
        within(ahead, dayOf(item)) &&
        !confirmed.some((block) => isFor(block, item)),
    ),
    ...confirmed
      .filter((block) => within(ahead, seoulDay(block.start)))
      .map(({ start, kind, title }) => ({ start: seoulStart(start), kind, title })),
  ]
    .map(({ start, kind, title }) => ({ start, kind, title }))
    .sort((a, b) => a.start.localeCompare(b.start) || a.title.localeCompare(b.title));
  const { conflicts } = planWindow({
    ...ahead,
    busy: [],
    items,
    blocks: confirmed,
    rules: [],
    now,
  });
  return {
    ...ahead,
    plans,
    conflicts: conflicts.filter((conflict: PlanConflict) => conflict.kind === 'overlap'),
  };
}

export function reportData(options: {
  period: ReportPeriod;
  days: ReportDays;
  schedule: Schedule;
  blocks: PlannedBlock[];
  headlines: ReportData['headlines'];
  now: Date;
}): ReportData {
  const { period, days, schedule, blocks, headlines, now } = options;
  const { items } = schedule;
  const past = items.filter((item) => within(days.past, dayOf(item)));
  const confirmed = blocks.filter(({ status }) => status === 'confirmed' || status === 'done');
  const own = confirmed.filter(({ start }) => within(days.past, seoulDay(start)));
  return {
    past: {
      ...days.past,
      kinds: per(past, 'kind'),
      apps: per(past, 'app'),
      parts: partsOf(period, days.past).map((part) => ({
        ...part,
        ...count(past.filter((item) => within(part, dayOf(item)))),
      })),
      blocks: { count: own.length, minutes: own.reduce((sum, { minutes }) => sum + minutes, 0) },
    },
    ahead: days.ahead && aheadOf(days.ahead, items, confirmed, now),
    headlines,
    missing: missingApps(schedule),
  };
}

/** The apps that did not answer now. One that shared-ai does not know (`not_connected`) has nothing to miss. */
export const missingApps = (schedule: Schedule): ScheduleApp[] =>
  schedule.apps
    .filter(({ status }) => status === 'unavailable' || status === 'cached')
    .map(({ app }) => app);
