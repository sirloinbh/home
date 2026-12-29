import type { Schedule, ScheduleApp, ScheduleKind } from '../../../shared/contract';
import { formatDate, serviceToday } from '../lib/format';
import { appLabel } from '../today-data';

// #31 The words and the day groups of the Schedule screen.

export type PlannedItem = Schedule['items'][number];

/** The number of days the screen shows, today included. */
const DAYS = 14;
const DAY_MS = 86_400_000;

const addDays = (date: string, days: number) =>
  new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

export function scheduleRange(now?: Date) {
  const from = serviceToday(now);
  return { from, to: addDays(from, DAYS - 1) };
}

export const kindLabels: Record<ScheduleKind, string> = {
  workout: 'Workout',
  study: 'Study',
  interview: 'Interview',
  exam: 'Exam',
  routine: 'Routine',
  task: 'Task',
  other: 'Other',
};

/** The entries by day, in the order they came. Days without one are left out. */
export function byDay<T extends { start: string }>(items: T[]): [day: string, items: T[]][] {
  const days = new Map<string, T[]>();
  for (const item of items) {
    const day = item.start.slice(0, 10);
    days.set(day, [...(days.get(day) ?? []), item]);
  }
  return [...days].sort(([a], [b]) => a.localeCompare(b));
}

export function dayTitle(day: string, today: string) {
  const text = formatDate(day, 'long');
  if (day === today) return `Today, ${text}`;
  return day === addDays(today, 1) ? `Tomorrow, ${text}` : text;
}

/** `start` always carries the Seoul offset, so its own clock time is the Seoul time. */
export function timeText({ start, fixed }: Pick<PlannedItem, 'start' | 'fixed'>) {
  if (start.length > 10) return start.slice(11, 16);
  return fixed ? 'All day' : 'Any time';
}

const seoulTime = new Intl.DateTimeFormat('en-US', {
  timeZone: 'Asia/Seoul',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  hourCycle: 'h23',
});

const names = (apps: ScheduleApp[]) =>
  new Intl.ListFormat('en-US', { type: 'conjunction' }).format(apps.map(appLabel));

/** What the reader must know about apps that did not answer. */
export function appNotes(apps: Schedule['apps']): string[] {
  const notes = apps
    .filter((entry) => entry.status === 'cached' && entry.fetchedAt)
    .map(
      ({ app, fetchedAt }) =>
        `${appLabel(app)} did not answer. These are its plans from ${seoulTime.format(new Date(fetchedAt!))}.`,
    );
  const only = (status: Schedule['apps'][number]['status']) =>
    apps.filter((entry) => entry.status === status).map(({ app }) => app);
  const failed = only('unavailable');
  if (failed.length) notes.push(`Could not load the plans of ${names(failed)}.`);
  const missing = only('not_connected');
  if (missing.length) notes.push(`Not connected yet: ${names(missing)}.`);
  return notes;
}
