import { QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { CaptureCard } from './capture-card';
import { nameText, valueLines } from './lib/ai-capture';
import { createQueryClient } from './lib/query';
import { TodayCards } from './today-cards';

const ORIGIN = 'https://ai.daysofme.com';

const proposals = [
  {
    id: 'p1',
    app: 'workout_memo',
    tool: 'add_workout',
    input: { name: 'Bench press', weightKg: 60, sets: 5, reps: 5 },
  },
  {
    id: 'p2',
    app: 'money_ledger',
    tool: 'add_entry',
    input: { memo: 'Lunch kimchi stew', amount: 9000 },
  },
];

const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

/** Answers each call in order and keeps the calls for checking. */
const serve = (...answers: Response[]) => {
  const fetchMock = vi.fn(() =>
    Promise.resolve(answers.shift() ?? json(500, { error: 'unexpected call' })),
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const bodyOf = (fetchMock: ReturnType<typeof serve>, call: number) =>
  JSON.parse(
    ((fetchMock.mock.calls[call] as unknown as [string, RequestInit])[1].body as string) ?? '{}',
  ) as Record<string, unknown>;

const urlOf = (fetchMock: ReturnType<typeof serve>, call: number) =>
  (fetchMock.mock.calls[call] as unknown as [string])[0];

const show = (origin: string | null = ORIGIN) =>
  render(
    <QueryClientProvider client={createQueryClient()}>
      <CaptureCard origin={origin} />
    </QueryClientProvider>,
  );

const type = (text: string) => {
  fireEvent.change(screen.getByLabelText('What did you do?'), { target: { value: text } });
  fireEvent.click(screen.getByRole('button', { name: 'Review' }));
};

afterEach(() => vi.unstubAllGlobals());

test('names and values read as plain text', () => {
  expect(nameText('workout_memo')).toBe('Workout memo');
  expect(valueLines({ name: 'Bench press', weightKg: 60, note: '', skipped: null })).toEqual([
    'Name: Bench press',
    'WeightKg: 60',
  ]);
});

test('a sentence lists what it would record and nothing runs before the confirmation', async () => {
  const fetchMock = serve(json(200, { captureId: 'c1', proposals, note: '' }));
  show();
  type('bench 60kg 5x5 and lunch kimchi stew 9000 won');
  const list = await screen.findByRole('region', { name: 'Records to create' });
  expect(list).toHaveTextContent('Workout memo: Add workout');
  expect(list).toHaveTextContent('Name: Bench press');
  expect(list).toHaveTextContent('Money ledger: Add entry');
  expect(fetchMock).toHaveBeenCalledTimes(1);
  expect(urlOf(fetchMock, 0)).toBe(`${ORIGIN}/api/chat/capture`);
  expect(bodyOf(fetchMock, 0)).toEqual({ text: 'bench 60kg 5x5 and lunch kimchi stew 9000 won' });
  expect(screen.getByRole('button', { name: 'Record 2 items' })).toBeInTheDocument();
  // A screen reader hears that there is something to confirm.
  expect(screen.getByRole('status')).toHaveTextContent('2 records to confirm');
});

test('only the approved proposals are confirmed, and each result is shown', async () => {
  const fetchMock = serve(
    json(200, { captureId: 'c1', proposals, note: '' }),
    json(200, { results: [{ id: 'p1', ok: true, summary: 'Added a workout' }] }),
  );
  show();
  type('two things');
  await screen.findByRole('region', { name: 'Records to create' });
  fireEvent.click(screen.getByRole('checkbox', { name: /Money ledger: Add entry/ }));
  const record = screen.getByRole('button', { name: 'Record 1 item' });
  record.focus();
  fireEvent.click(record);
  expect(await screen.findByText('Done: Added a workout')).toBeInTheDocument();
  expect(urlOf(fetchMock, 1)).toBe(`${ORIGIN}/api/chat/capture/confirm`);
  expect(bodyOf(fetchMock, 1)).toEqual({ captureId: 'c1', approve: ['p1'] });
  expect(screen.queryByRole('region', { name: 'Records to create' })).toBeNull();
  expect(screen.getByRole('list', { name: 'What was recorded' })).toHaveFocus();
  expect(screen.getByLabelText('What did you do?')).toHaveValue('');
});

test('a failed record is shown as failed', async () => {
  serve(
    json(200, { captureId: 'c1', proposals: [proposals[0]], note: '' }),
    json(200, { results: [{ id: 'p1', ok: false, summary: 'The app does not answer' }] }),
  );
  show();
  type('bench');
  fireEvent.click(await screen.findByRole('button', { name: 'Record 1 item' }));
  expect(await screen.findByText(/Failed: The app does not answer/)).toBeInTheDocument();
});

test('while the records are written, cancel and the choices are locked and new text is kept', async () => {
  let answer: (response: Response) => void = () => undefined;
  const fetchMock = vi
    .fn<() => Promise<Response>>()
    .mockResolvedValueOnce(json(200, { captureId: 'c1', proposals, note: '' }))
    .mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
  vi.stubGlobal('fetch', fetchMock);
  show();
  type('two things');
  fireEvent.click(await screen.findByRole('button', { name: 'Record 2 items' }));
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  expect(cancel).toBeDisabled();
  for (const box of screen.getAllByRole('checkbox')) expect(box).toBeDisabled();
  fireEvent.click(cancel);
  expect(screen.getByRole('region', { name: 'Records to create' })).toBeInTheDocument();
  const input = screen.getByLabelText('What did you do?');
  input.focus();
  fireEvent.change(input, { target: { value: 'the next thing' } });
  answer(json(200, { results: proposals.map(({ id }) => ({ id, ok: true, summary: 'Added' })) }));
  expect(await screen.findByText('Recorded.')).toBeInTheDocument();
  expect(input).toHaveValue('the next thing');
  expect(input).toHaveFocus();
});

test('a partly failed confirm keeps the sentence and the values that were not recorded', async () => {
  serve(
    json(200, { captureId: 'c1', proposals, note: '' }),
    json(200, {
      results: [
        { id: 'p1', ok: true, summary: 'Added a workout' },
        { id: 'p2', ok: false, summary: 'The app does not answer' },
      ],
    }),
  );
  show();
  type('two things');
  fireEvent.click(await screen.findByRole('button', { name: 'Record 2 items' }));
  const list = await screen.findByRole('list', { name: 'What was recorded' });
  expect(screen.getByLabelText('What did you do?')).toHaveValue('two things');
  expect(list).toHaveTextContent('Failed: The app does not answer');
  expect(list).toHaveTextContent(
    'Money ledger: Add entry · Memo: Lunch kimchi stew · Amount: 9000',
  );
  expect(list).not.toHaveTextContent('Bench press');
});

test('cancelling records nothing', async () => {
  const fetchMock = serve(json(200, { captureId: 'c1', proposals, note: '' }));
  show();
  type('two things');
  await screen.findByRole('region', { name: 'Records to create' });
  const cancel = screen.getByRole('button', { name: 'Cancel' });
  cancel.focus();
  fireEvent.click(cancel);
  expect(screen.queryByRole('region', { name: 'Records to create' })).toBeNull();
  expect(screen.getByLabelText('What did you do?')).toHaveFocus();
  expect(screen.getByRole('status')).toBeEmptyDOMElement();
  expect(fetchMock).toHaveBeenCalledTimes(1);
});

test('a sentence with nothing to record says so', async () => {
  serve(
    json(200, { captureId: 'c1', proposals: [], note: 'I could not find anything to record.' }),
  );
  show();
  type('hello');
  expect(await screen.findByText('I could not find anything to record.')).toBeInTheDocument();
  expect(screen.queryByRole('region', { name: 'Records to create' })).toBeNull();
});

test('a refused request shows the server message', async () => {
  serve(
    json(429, { error: 'The monthly AI limit is reached. It resets at the start of next month.' }),
  );
  show();
  type('bench');
  expect(await screen.findByText(/monthly AI limit is reached/)).toBeInTheDocument();
});

test('an expired capture shows the message and keeps nothing recorded', async () => {
  serve(
    json(200, { captureId: 'c1', proposals, note: '' }),
    json(404, { error: 'These proposals expired or were already answered' }),
  );
  show();
  type('two things');
  fireEvent.click(await screen.findByRole('button', { name: 'Record 2 items' }));
  expect(await screen.findByText(/expired or were already answered/)).toBeInTheDocument();
});

test('without an AI service address (local, apex host) the card is not shown', () => {
  const fetchMock = serve();
  show(null);
  expect(screen.queryByRole('region', { name: 'Quick capture' })).toBeNull();
  expect(fetchMock).not.toHaveBeenCalled();
});

test.each([
  { name: 'one of two records', ok: [true, false], todayCalls: 2 },
  { name: 'no record', ok: [false, false], todayCalls: 1 },
])('after $name was created, Today was asked $todayCalls time(s)', async ({ ok, todayCalls }) => {
  const paths: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn((url: string) => {
      const path = new URL(url).pathname;
      paths.push(path);
      if (path === '/api/chat/today') return Promise.resolve(json(200, { cards: [] }));
      if (path === '/api/chat/capture')
        return Promise.resolve(json(200, { captureId: 'c1', proposals, note: '' }));
      return Promise.resolve(
        json(200, {
          results: proposals.map(({ id }, i) => ({ id, ok: ok[i], summary: `Result ${id}` })),
        }),
      );
    }),
  );
  render(
    <QueryClientProvider client={createQueryClient()}>
      <TodayCards origin={ORIGIN} />
      <CaptureCard origin={ORIGIN} />
    </QueryClientProvider>,
  );
  await screen.findByText(/No app answers yet/);
  type('two things');
  fireEvent.click(await screen.findByRole('button', { name: 'Record 2 items' }));
  await screen.findByText(/Result p1/);
  const asked = () => paths.filter((path) => path === '/api/chat/today').length;
  await waitFor(() => expect(asked()).toBe(todayCalls));
});
