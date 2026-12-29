import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';

import { App } from './app';

const answer = (status: number, body: unknown) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(() => Promise.resolve(new Response(JSON.stringify(body), { status }))),
  );

afterEach(() => vi.unstubAllGlobals());

test('says that the server is checked, and nothing once it answers', async () => {
  answer(200, { status: 'ok' });
  render(<App />);
  expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument();
  expect(screen.getByText('Checking server…')).toBeInTheDocument();
  await waitFor(() => expect(screen.queryByText('Checking server…')).not.toBeInTheDocument());
  expect(screen.queryByText(/Server connected/)).not.toBeInTheDocument();
});

test('shows why the server check failed', async () => {
  answer(503, { error: 'The database does not answer' });
  render(<App />);
  expect((await screen.findAllByText('The database does not answer'))[0]).toHaveAttribute(
    'role',
    'status',
  );
});
