import type { Insight, Report, ReportData, ReportPeriod } from '../../../shared/contract';
import { formatDate, formatDuration, plural } from '../lib/format';
import { apiKey, useApiQuery } from '../lib/query';

// #36 The data and the words of the Reports screen.

export const views = ['day', 'week', 'month', 'insights'] as const;
export type View = (typeof views)[number];

export const useReports = (period: ReportPeriod) =>
  useApiQuery<Report[]>(apiKey('/api/reports', period), `/api/reports?period=${period}`);

export const useInsights = (app: string) =>
  useApiQuery<Insight[]>(
    apiKey('/api/insights', app),
    app ? `/api/insights?app=${encodeURIComponent(app)}` : '/api/insights',
  );

export const useLatestInsights = (enabled = true) =>
  useApiQuery<Insight[]>(apiKey('/api/insights/latest'), '/api/insights/latest', { enabled });

/** The place of an insight on the Reports screen. */
export const insightPath = ({ app, id }: Insight) =>
  `/reports?view=insights&app=${encodeURIComponent(app)}#insight-${id}`;

/** "Tue, Dec 29, 2026" for a day, "Dec 21 – Dec 27, 2026" for more. */
export const daysText = (from: string, to: string) =>
  from === to
    ? formatDate(from, 'long')
    : `${formatDate(from, from.slice(0, 4) === to.slice(0, 4) ? 'short' : 'medium')} – ${formatDate(to)}`;

type Count = { planned: number; done: number };
export const doneText = ({ planned, done }: Count) => `${done} of ${planned} done`;

export const total = (counts: Count[]): Count => ({
  planned: counts.reduce((sum, { planned }) => sum + planned, 0),
  done: counts.reduce((sum, { done }) => sum + done, 0),
});

/** The parts with the largest and the smallest share done; null while they do not differ. */
export function bestAndWorst(parts: ReportData['past']['parts']) {
  const byShare = parts
    .filter(({ planned }) => planned > 0)
    .sort((a, b) => b.done / b.planned - a.done / a.planned || b.done - a.done);
  const [best, worst] = [byShare[0], byShare.at(-1)];
  if (!best || !worst || best.done / best.planned === worst.done / worst.planned) return null;
  return { best, worst };
}

export const blocksText = ({ count, minutes }: ReportData['past']['blocks']) =>
  `${plural(count, 'block')} confirmed in home, ${formatDuration(minutes)}`;
