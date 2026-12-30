import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, expect, test, vi } from 'vitest';

import { onUnauthorized } from './lib/api';
import { createQueryClient } from './lib/query';
import type { useLatestInsights } from './reports/reports-data';
import { TodayCards } from './today-cards';
import { appLink, fetchToday } from './today-data';

// The insights come from home's own API; `fetch` in these tests is the AI service.
vi.mock(import('./reports/reports-data'), async (load) => ({
  ...(await load()),
  useLatestInsights: () =>
    ({
      data: [
        {
          id: 7,
          app: 'study-log',
          period: 'day',
          start: '2026-12-06',
          end: '2026-12-06',
          title: 'Review quiz',
          body: 'Text',
        },
      ],
    }) as ReturnType<typeof useLatestInsights>,
}));

const summary = (headline: string, empty = false) => ({
  date: '2026-12-07',
  headline,
  items: empty ? [] : [{ label: 'Sets', value: '14' }],
  empty,
  path: '/today',
});

const answer = (status: number, body: unknown) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

const show = (origin: string | null = 'https://ai.daysofme.com') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <MemoryRouter>
        <TodayCards origin={origin} />
      </MemoryRouter>
    </QueryClientProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('appLink joins the app address and the summary path, and knows only listed apps', () => {
  expect(appLink('study-log', '/today')).toBe('https://study-log.daysofme.com/today');
  expect(appLink('study-log', 'today')).toBe('https://study-log.daysofme.com/today');
  expect(appLink('unknown-app', '/today')).toBeNull();
});

test('one card per app with its headline and figures, and a link into the app', async () => {
  const fetchMock = answer(200, {
    cards: [
      { app: 'workout-memo', summary: summary('2 workouts, 14 sets') },
      { app: 'study-log', summary: summary('Nothing recorded today', true) },
      { app: 'health-log', error: 'The app did not answer' },
    ],
  });
  vi.stubGlobal('fetch', fetchMock);
  show();
  expect(await screen.findByText('2 workouts, 14 sets')).toBeInTheDocument();
  const cards = screen.getAllByRole('listitem');
  expect(within(cards[0]).getByText('Sets')).toBeInTheDocument();
  expect(within(cards[0]).getByRole('link', { name: /Open/ })).toHaveAttribute(
    'href',
    'https://workout-memo.daysofme.com/today',
  );
  // Nothing recorded: the link offers to add.
  expect(within(cards[1]).getByRole('link', { name: /Add/ })).toHaveAttribute(
    'href',
    'https://study-log.daysofme.com/today',
  );
  // The latest insight about an app is one click away.
  expect(within(cards[1]).getByRole('link', { name: /Insight: Review quiz/ })).toHaveAttribute(
    'href',
    '/reports?view=insights&app=study-log#insight-7',
  );
  // An app that did not answer says so and has no link.
  expect(within(cards[2]).getByText('Could not load: The app did not answer')).toBeInTheDocument();
  expect(within(cards[2]).queryByRole('link')).toBeNull();
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://ai.daysofme.com/api/chat/today');
  expect(init.method).toBe('POST');
  expect(init.credentials).toBe('include');
  expect(init.headers).toMatchObject({ 'x-requested-with': 'ai-shell' });
});

test('with no cards the card says no app answers yet', async () => {
  vi.stubGlobal('fetch', answer(200, { cards: [] }));
  show();
  expect(await screen.findByText(/No app answers yet/)).toBeInTheDocument();
});

test('a refused request shows the server message and a retry', async () => {
  vi.stubGlobal('fetch', answer(401, { error: 'Sign in first' }));
  show();
  expect(await screen.findByText('Sign in first')).toBeInTheDocument();
});

test('an unreachable service is explained', async () => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.reject(new TypeError('offline'))),
  );
  await expect(fetchToday('https://ai.daysofme.com')).rejects.toThrow(
    'Cannot reach the AI service',
  );
});

test('without an AI service (local, IP, apex) the card is not shown', () => {
  const fetchMock = answer(200, { cards: [] });
  vi.stubGlobal('fetch', fetchMock);
  const { container } = show(null);
  expect(container).toBeEmptyDOMElement();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('a failed refresh keeps the loaded cards with a note, and the retry clears it', async () => {
  const fetchMock = answer(200, {
    cards: [{ app: 'workout-memo', summary: summary('2 workouts, 14 sets') }],
  });
  vi.stubGlobal('fetch', fetchMock);
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter>
        <TodayCards origin="https://ai.daysofme.com" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('2 workouts, 14 sets');
  fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')));
  await act(() => client.refetchQueries({ queryKey: ['today'] }));
  expect(await screen.findByText(/Could not refresh/)).toBeInTheDocument();
  expect(screen.getByText('2 workouts, 14 sets')).toBeInTheDocument();
  let finish: (response: Response) => void = () => undefined;
  fetchMock.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
  expect(await screen.findByLabelText('Trying again')).toBeInTheDocument();
  finish(new Response(JSON.stringify({ cards: [] }), { status: 200 }));
  expect(await screen.findByText(/No app answers yet/)).toBeInTheDocument();
  expect(screen.queryByText(/Could not refresh/)).toBeNull();
});

test('coming back to the window within 30 seconds sends no request, later it does', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const fetchMock = answer(200, {
    cards: [{ app: 'workout-memo', summary: summary('2 workouts, 14 sets') }],
  });
  vi.stubGlobal('fetch', fetchMock);
  render(
    <QueryClientProvider client={createQueryClient()}>
      <MemoryRouter>
        <TodayCards origin="https://ai.daysofme.com" />
      </MemoryRouter>
    </QueryClientProvider>,
  );
  await screen.findByText('2 workouts, 14 sets');
  const focus = () => fireEvent(window, new Event('visibilitychange'));
  vi.setSystemTime(Date.now() + 29_000);
  focus();
  expect(fetchMock).toHaveBeenCalledTimes(1);
  vi.setSystemTime(Date.now() + 2_000);
  focus();
  await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
});

test('an expired session is reported to the sign-in gate once, and other errors are not (#57)', async () => {
  const signIn = vi.fn();
  const stop = onUnauthorized(signIn);
  try {
    vi.stubGlobal('fetch', answer(403, { error: 'Not allowed' }));
    await expect(fetchToday('https://ai.daysofme.com')).rejects.toThrow('Not allowed');
    expect(signIn).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', answer(401, { error: 'Sign in first' }));
    await expect(fetchToday('https://ai.daysofme.com')).rejects.toThrow('Sign in first');
    expect(signIn).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
