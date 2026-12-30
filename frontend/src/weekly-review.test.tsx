import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { onUnauthorized } from './lib/api';
import { createQueryClient } from './lib/query';
import { WeeklyReviewCard } from './weekly-review';
import { fetchWeeklyReview, weekText } from './weekly-review-data';

const review = {
  weekStart: '2026-11-30',
  weekEnd: '2026-12-06',
  body: '**Good week.** Three workouts and six routine days.\n\n- Sleep a bit more\n- Review the budget',
  createdAt: '2026-12-06T11:00:00.000Z',
};

const answer = (status: number, body: unknown) =>
  vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status })));

const show = (origin: string | null = 'https://ai.daysofme.com') =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <WeeklyReviewCard origin={origin} />
    </QueryClientProvider>,
  );

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

test('weekText names the week in short dates', () => {
  expect(weekText(review)).toBe('Nov 30 – Dec 6');
});

test('the card shows the week and the text of the latest review', async () => {
  const fetchMock = answer(200, { review });
  vi.stubGlobal('fetch', fetchMock);
  show();
  expect(await screen.findByText('Week of Nov 30 – Dec 6')).toBeInTheDocument();
  expect(screen.getByRole('region', { name: 'Weekly review' })).toHaveTextContent('Good week.');
  expect(screen.getByText('Sleep a bit more')).toBeInTheDocument();
  const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
  expect(url).toBe('https://ai.daysofme.com/api/chat/weekly-review');
  expect(init.method).toBe('POST');
  expect(init.credentials).toBe('include');
  expect(init.headers).toMatchObject({ 'x-requested-with': 'ai-shell' });
});

test('before the first review the card says so', async () => {
  vi.stubGlobal('fetch', answer(200, { review: null }));
  show();
  expect(await screen.findByText(/No review yet/)).toBeInTheDocument();
});

test('a refused request shows the server message and a retry that asks again', async () => {
  const fetchMock = answer(403, { error: 'This account may not use the AI shell' });
  vi.stubGlobal('fetch', fetchMock);
  show();
  expect(await screen.findByText(/This account may not use the AI shell/)).toBeInTheDocument();
  fetchMock.mockImplementation(() =>
    Promise.resolve(new Response(JSON.stringify({ review }), { status: 200 })),
  );
  screen.getByRole('button', { name: 'Try again' }).click();
  expect(await screen.findByText('Week of Nov 30 – Dec 6')).toBeInTheDocument();
});

test('an unreachable service says so', async () => {
  await expect(
    (async () => {
      vi.stubGlobal(
        'fetch',
        vi.fn(() => Promise.reject(new TypeError('network'))),
      );
      return fetchWeeklyReview('https://ai.daysofme.com');
    })(),
  ).rejects.toThrow('Cannot reach the AI service');
});

test('without an AI service address (local, apex host) the card is not shown', () => {
  const fetchMock = answer(200, { review });
  vi.stubGlobal('fetch', fetchMock);
  show(null);
  expect(screen.queryByRole('region', { name: 'Weekly review' })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test('a loaded review is not asked for on every focus, and stays when a refresh fails', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  const fetchMock = answer(200, { review });
  vi.stubGlobal('fetch', fetchMock);
  const client = createQueryClient();
  render(
    <QueryClientProvider client={client}>
      <WeeklyReviewCard origin="https://ai.daysofme.com" />
    </QueryClientProvider>,
  );
  await screen.findByText('Week of Nov 30 – Dec 6');
  vi.setSystemTime(Date.now() + 10 * 60_000);
  fireEvent(window, new Event('visibilitychange'));
  expect(fetchMock).toHaveBeenCalledTimes(1);
  fetchMock.mockImplementationOnce(() => Promise.reject(new TypeError('offline')));
  await act(() => client.refetchQueries({ queryKey: ['weekly-review'] }));
  expect(await screen.findByText(/Could not refresh/)).toBeInTheDocument();
  expect(screen.getByText('Sleep a bit more')).toBeInTheDocument();
});

test('an expired session is reported to the sign-in gate once, and other errors are not (#57)', async () => {
  const signIn = vi.fn();
  const stop = onUnauthorized(signIn);
  try {
    vi.stubGlobal('fetch', answer(403, { error: 'Not allowed' }));
    await expect(fetchWeeklyReview('https://ai.daysofme.com')).rejects.toThrow('Not allowed');
    expect(signIn).not.toHaveBeenCalled();
    vi.stubGlobal('fetch', answer(401, { error: 'Sign in first' }));
    await expect(fetchWeeklyReview('https://ai.daysofme.com')).rejects.toThrow('Sign in first');
    expect(signIn).toHaveBeenCalledTimes(1);
  } finally {
    stop();
  }
});
