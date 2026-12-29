import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import type { Insight, Report } from '../../../shared/contract';
import { createQueryClient } from '../lib/query';
import { bestAndWorst, daysText } from './reports-data';
import { ReportsPage } from './reports-page';

const report = (change: Partial<Report>): Report => ({
  id: 1,
  period: 'day',
  start: '2026-12-30',
  end: '2026-12-30',
  summary: 'You studied **two** hours.',
  data: {
    past: {
      from: '2026-12-29',
      to: '2026-12-29',
      kinds: [
        { kind: 'study', planned: 3, done: 2 },
        { kind: 'workout', planned: 1, done: 0 },
      ],
      apps: [{ app: 'study-log', planned: 4, done: 2 }],
      parts: [],
      blocks: { count: 1, minutes: 90 },
    },
    ahead: {
      from: '2026-12-30',
      to: '2026-12-30',
      plans: [
        { start: '2026-12-30', kind: 'routine', title: 'Clean' },
        { start: '2026-12-30T14:00:00+09:00', kind: 'interview', title: 'Acme' },
      ],
      conflicts: [{ kind: 'overlap', day: '2026-12-30', titles: ['Acme', 'Dentist'] }],
    },
    headlines: [{ app: 'study-log', headline: '2 reviews due' }],
    missing: ['job-hunt'],
  },
  ...change,
});
const insight = (id: number, app: string, title: string): Insight => ({
  id,
  app,
  period: 'day',
  start: '2026-12-29',
  end: '2026-12-29',
  title,
  body: `Text of ${title}`,
});

const show = (answers: Record<string, unknown>, path = '/reports') => {
  const fetchMock = vi.fn((url: string) =>
    Promise.resolve(
      url in answers
        ? Response.json(answers[url])
        : Response.json({ error: `No answer for ${url}` }, { status: 400 }),
    ),
  );
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter initialEntries={[path]}>
        <ReportsPage />
      </MemoryRouter>
    </QueryClientProvider>,
  );
};
const blockWith = (name: string | RegExp) =>
  screen.getByRole('heading', { level: 2, name }).closest('details')!;

afterEach(() => vi.unstubAllGlobals());

test('the newest morning brief is open: text, plans, clashes and the figures of yesterday', async () => {
  const old = report({ id: 2, start: '2026-12-29', end: '2026-12-29', summary: null });
  show({ '/api/reports?period=day': [report({}), old] });
  await screen.findByRole('heading', { level: 2, name: 'Wed, Dec 30, 2026' });
  const newest = blockWith('Wed, Dec 30, 2026');
  expect(newest).toHaveAttribute('open');
  expect(newest).toHaveTextContent('You studied two hours.');
  expect(
    within(within(newest).getByRole('list', { name: 'Plans' }))
      .getAllByRole('listitem')
      .map((line) => line.textContent),
  ).toEqual(['Any timeClean (Routine)', '14:00Acme (Interview)']);
  expect(newest).toHaveTextContent('Acme and Dentist are at the same time on Wed, Dec 30, 2026.');
  expect(newest).toHaveTextContent('All plans2 of 4 done');
  expect(newest).toHaveTextContent('Study2 of 3 done');
  expect(newest).toHaveTextContent('1 block confirmed in home, 1h 30m');
  expect(newest).toHaveTextContent('Study Log: 2 reviews due');
  expect(newest).toHaveTextContent(/did not answer.*Job Hunt\./);
  const older = blockWith('Tue, Dec 29, 2026');
  expect(older).not.toHaveAttribute('open');
  expect(older).toHaveTextContent('The AI summary is not written yet.');
});

test('a period without a report says when one is written, and a failed load offers a retry', async () => {
  show({ '/api/reports?period=day': [] });
  expect(await screen.findByText('One is written every morning at 07:00.')).toBeInTheDocument();
  fireEvent.click(screen.getByRole('radio', { name: 'Week' }));
  expect(await screen.findByText('No answer for /api/reports?period=week')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});

test('insights are filtered per app, and a link opens the one it names', async () => {
  // jsdom has no layout.
  const scrolledTo: string[] = [];
  Element.prototype.scrollIntoView = function (this: Element) {
    scrolledTo.push(this.id);
  };
  const [quiz, news, old] = [
    insight(3, 'study-log', 'Quiz'),
    insight(2, 'mock-trading', 'News'),
    insight(1, 'study-log', 'Old quiz'),
  ];
  show(
    {
      '/api/insights/latest': [news, quiz],
      '/api/insights': [quiz, news, old],
      '/api/insights?app=study-log': [quiz, old],
    },
    '/reports?view=insights&app=study-log#insight-1',
  );
  await screen.findByRole('heading', { level: 2, name: /^Old quiz: Study Log/ });
  expect(blockWith(/^Old quiz/)).toHaveAttribute('open');
  expect(scrolledTo).toEqual(['insight-1']);
  expect(blockWith(/^Quiz/)).not.toHaveAttribute('open');
  const filter = screen.getByLabelText('App');
  expect(filter).toHaveValue('study-log');
  fireEvent.change(filter, { target: { value: '' } });
  expect(await screen.findByRole('heading', { name: /^News: Mock Trading/ })).toBeInTheDocument();
});

test('the best and the worst part, and the days in words', () => {
  const part = (day: string, planned: number, done: number) => ({
    from: day,
    to: day,
    planned,
    done,
  });
  const [mon, tue, wed] = [
    part('2026-12-21', 2, 2),
    part('2026-12-22', 0, 0),
    part('2026-12-23', 2, 1),
  ];
  expect(bestAndWorst([wed, tue, mon])).toEqual({ best: mon, worst: wed });
  expect(bestAndWorst([mon, tue])).toBeNull();
  expect(daysText('2026-12-21', '2026-12-27')).toBe('Dec 21 – Dec 27, 2026');
  expect(daysText('2026-12-28', '2027-01-03')).toBe('Dec 28, 2026 – Jan 3, 2027');
});
