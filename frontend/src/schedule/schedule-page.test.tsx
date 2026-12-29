import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

import type { Plan, PlanBlock, Schedule } from '../../../shared/contract';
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

const noPlan: Plan = { current: true, blocks: [], conflicts: [] };
const serve = (status: number, body: unknown, plan: () => Plan = () => noPlan, changed = 1) => {
  const fetchMock = vi.fn((path: string, _init?: RequestInit) => {
    if (path === '/api/plan') return Promise.resolve(Response.json(plan()));
    if (path === '/api/plan/answer') return Promise.resolve(Response.json({ changed }));
    return Promise.resolve(new Response(JSON.stringify(body), { status }));
  });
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
  expect(fetchMock.mock.calls.map(([path]) => path)).toContain(
    '/api/schedule?from=2026-12-29&to=2027-01-11',
  );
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

const block = (change: Partial<PlanBlock>): PlanBlock => ({
  id: 1,
  kind: 'study',
  title: 'SQL book',
  start: '2026-12-30T11:00:00.000Z',
  minutes: 90,
  app: 'study-log',
  itemId: 'schedule-item-7',
  status: 'proposed',
  ...change,
});
const preparation = block({
  id: 2,
  kind: 'preparation',
  title: 'Prepare: Acme interview',
  start: '2026-12-30T00:00:00.000Z',
  minutes: 60,
  app: 'job-hunt',
  itemId: 'event-1',
});
const answers = (fetchMock: ReturnType<typeof serve>) =>
  fetchMock.mock.calls
    .filter(([path]) => path === '/api/plan/answer')
    .map(([, init]) => JSON.parse(init?.body as string) as unknown);

test('proposals are confirmed one by one or all at once, and then have their time in the day', async () => {
  let blocks = [preparation, block({})];
  const fetchMock = serve(200, schedule, () => ({ ...noPlan, blocks }));
  show();
  const proposals = await screen.findByRole('region', { name: 'Proposals' });
  expect(proposals).toHaveTextContent('Wed, Dec 30, 2026, 20:00 · 1h 30m');
  blocks = [preparation, block({ status: 'confirmed' })];
  fireEvent.click(
    within(proposals).getByRole('button', { name: 'Confirm SQL book, Wed, Dec 30, 2026, 20:00' }),
  );
  expect(await screen.findByText('Confirmed.')).toBeInTheDocument();
  expect(answers(fetchMock)).toEqual([{ ids: [1], status: 'confirmed' }]);
  expect(screen.getByRole('heading', { name: 'Schedule', level: 1 })).toHaveFocus();
  const day = screen.getByRole('region', { name: 'Tomorrow, Wed, Dec 30, 2026' });
  const [interview, study] = within(day).getAllByRole('listitem');
  expect(interview).toHaveTextContent('14:00');
  expect(study).toHaveTextContent(/20:00.*SQL book.*Confirmed/);

  blocks = [{ ...preparation, status: 'confirmed' }];
  fireEvent.click(screen.getByRole('button', { name: 'Remove the planned time of SQL book' }));
  expect(await screen.findByText('Removed from the plan.')).toBeInTheDocument();
  expect(answers(fetchMock)[1]).toEqual({ ids: [1], status: 'declined' });
  expect(screen.getByRole('heading', { name: 'Schedule', level: 1 })).toHaveFocus();
  expect(within(day).getAllByRole('listitem')[1]).toHaveTextContent(
    /09:00.*Prepare: Acme interview.*Preparation/,
  );
});

test('a proposal that is gone when all are confirmed is said', async () => {
  const fetchMock = serve(200, schedule, () => ({ ...noPlan, blocks: [preparation, block({})] }));
  show();
  fireEvent.click(await screen.findByRole('button', { name: 'Confirm all' }));
  expect(await screen.findByText(/The plan changed in the meantime/)).toBeInTheDocument();
  expect(answers(fetchMock)).toEqual([{ ids: [2, 1], status: 'confirmed' }]);
});

test('conflicts, an old plan and a failed plan each say so', async () => {
  serve(200, schedule, () => ({
    current: false,
    blocks: [preparation],
    conflicts: [
      { kind: 'overlap', day: '2026-12-30', titles: ['Acme interview', 'Exam'] },
      { kind: 'no_room', day: '2027-01-03', title: 'Workout', missing: 120 },
    ],
  }));
  const { unmount } = show();
  const conflicts = await screen.findByRole('region', { name: 'Conflicts' });
  expect(
    within(conflicts)
      .getAllByRole('listitem')
      .map((line) => line.textContent),
  ).toEqual([
    'Acme interview and Exam are at the same time on Wed, Dec 30, 2026.',
    'No room for 2h of “Workout” by Sun, Jan 3, 2027.',
  ]);
  expect(screen.getByText(/these are the proposals of the last plan/)).toBeInTheDocument();
  unmount();
  vi.stubGlobal(
    'fetch',
    vi.fn((path: string) =>
      Promise.resolve(
        path === '/api/plan'
          ? Response.json({ error: 'No plan today' }, { status: 400 })
          : Response.json(schedule),
      ),
    ),
  );
  show();
  await waitFor(() => expect(screen.getByText('No plan today')).toBeInTheDocument());
  expect(screen.getByRole('link', { name: 'Push day' })).toBeInTheDocument();
});
