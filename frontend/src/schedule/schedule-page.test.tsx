import { QueryClientProvider } from '@tanstack/react-query';
import { render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Schedule } from '../../../shared/contract';
import { createQueryClient } from '../lib/query';
import { SchedulePage } from './schedule-page';
import { scheduleRange } from './schedule-text';

const fresh = (app: Schedule['apps'][number]['app']) =>
  ({ app, status: 'fresh', fetchedAt: '2026-12-29T01:00:00.000Z' }) as const;

const schedule: Schedule = {
  connected: true,
  items: [
    {
      app: 'workout-memo',
      id: 'routine-1-2026-12-29',
      kind: 'workout',
      title: 'Push day',
      start: '2026-12-29',
      minutes: null,
      fixed: false,
      status: 'done',
      path: '/routines',
    },
    {
      app: 'study-log',
      id: 'schedule-item-7',
      kind: 'study',
      title: 'SQL book',
      start: '2026-12-30',
      minutes: 90,
      fixed: false,
      status: 'planned',
      path: '/schedules',
    },
    {
      app: 'job-hunt',
      id: 'event-1',
      kind: 'interview',
      title: 'Acme interview',
      start: '2026-12-30T14:00:00+09:00',
      minutes: null,
      fixed: true,
      status: 'planned',
      path: '/applications/3',
    },
  ],
  apps: [fresh('workout-memo'), fresh('study-log'), fresh('job-hunt')],
};

const serve = (status: number, body: unknown) => {
  const fetchMock = vi.fn((_path: string) =>
    Promise.resolve(new Response(JSON.stringify(body), { status })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const show = () =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <SchedulePage />
    </QueryClientProvider>,
  );

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-29T03:00:00Z') });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

test('the range is 14 days from today in Seoul', () => {
  // 00:30 on the 30th in Seoul is still the 29th in UTC.
  expect(scheduleRange(new Date('2026-12-29T15:30:00Z'))).toEqual({
    from: '2026-12-30',
    to: '2027-01-12',
  });
});

test('the plans of the apps are listed by day, with time, kind, length and a link', async () => {
  const fetchMock = serve(200, schedule);
  show();
  const today = await screen.findByRole('region', { name: 'Today, Tue, Dec 29, 2026' });
  expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/schedule?from=2026-12-29&to=2027-01-11');
  expect(today).toHaveTextContent('Any time');
  expect(today).toHaveTextContent('Done');
  expect(within(today).getByRole('link', { name: 'Push day' })).toHaveAttribute(
    'href',
    'https://workout-memo.daysofme.com/routines',
  );
  const tomorrow = screen.getByRole('region', { name: 'Tomorrow, Wed, Dec 30, 2026' });
  const [study, interview] = within(tomorrow).getAllByRole('listitem');
  expect(study).toHaveTextContent(/SQL book.*Study Log · 1h 30m.*Study/);
  expect(interview).toHaveTextContent(/14:00.*Acme interview.*Interview/);
  expect(screen.queryByRole('list', { name: 'Apps that did not answer' })).toBeNull();
});

test('apps that did not answer are named, with the time of the kept plans', async () => {
  serve(200, {
    ...schedule,
    apps: [
      { app: 'study-log', status: 'cached', fetchedAt: '2026-12-28T05:05:00.000Z' },
      { app: 'plan-routine', status: 'unavailable', fetchedAt: null },
      { app: 'cert-manager', status: 'unavailable', fetchedAt: null },
      { app: 'job-hunt', status: 'not_connected', fetchedAt: null },
    ],
  } satisfies Schedule);
  show();
  const notes = await screen.findByRole('list', { name: 'Apps that did not answer' });
  expect(
    within(notes)
      .getAllByRole('listitem')
      .map((note) => note.textContent),
  ).toEqual([
    'Study Log did not answer. These are its plans from Dec 28, 14:05.',
    'Could not load the plans of Plan · Practice · Routine · Feedback and Cert Manager.',
    'Not connected yet: Job Hunt.',
  ]);
});

test('no plans, and a server without access to the apps, each say so', async () => {
  serve(200, { ...schedule, items: [] });
  const { unmount } = show();
  expect(await screen.findByText('No plans in the next 14 days')).toBeInTheDocument();
  unmount();
  serve(200, { connected: false, items: [], apps: [] });
  show();
  expect(await screen.findByText('The apps are not connected yet')).toBeInTheDocument();
});

test('a failed load offers a retry', async () => {
  serve(400, { error: 'Ask for at most 62 days' });
  show();
  expect(await screen.findByText('Ask for at most 62 days')).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
});
